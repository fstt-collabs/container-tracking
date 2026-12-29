package organization

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"regexp"

	"container-tracking/api/internal/movement"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrCredentials  = errors.New("invalid username or password")
	usernamePattern = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,62}$`)
)

type Account struct {
	Username string `json:"username"`
	Role     string `json:"role"`
	Facility string `json:"facilityId"`
	Active   bool   `json:"active"`
}

type Assignment struct {
	Role     string `json:"role"`
	Facility string `json:"facilityId"`
	Active   bool   `json:"active"`
}

type Store struct {
	Local
	db *pgxpool.Pool
}

func Open(ctx context.Context, db *pgxpool.Pool, local Local, adminPassword string) (*Store, error) {
	if len(adminPassword) < 16 || len(adminPassword) > 256 {
		return nil, errors.New("ORG_ADMIN_PASSWORD must be 16–256 bytes")
	}
	if _, err := db.Exec(ctx, `
CREATE TABLE IF NOT EXISTS org_accounts (
    org text NOT NULL, username text NOT NULL, role text NOT NULL,
    facility text NOT NULL, active boolean NOT NULL, salt bytea NOT NULL, password bytea NOT NULL,
    PRIMARY KEY (org, username)
);
CREATE TABLE IF NOT EXISTS org_sessions (
    org text NOT NULL, username text NOT NULL, token bytea PRIMARY KEY, expires_at timestamptz NOT NULL,
    FOREIGN KEY (org, username) REFERENCES org_accounts (org, username)
);
CREATE INDEX IF NOT EXISTS org_sessions_account ON org_sessions (org, username);
CREATE TABLE IF NOT EXISTS org_gate_attestations (
    network text NOT NULL, registry text NOT NULL, equipment text NOT NULL, registration_tx text NOT NULL,
    leg_id uuid NOT NULL, kind text NOT NULL, envelope jsonb NOT NULL,
    PRIMARY KEY (network, registry, equipment, registration_tx, leg_id, kind)
);`); err != nil {
		return nil, err
	}
	store := &Store{Local: local, db: db}
	salt := randomBytes(16)
	_, err := db.Exec(ctx, `INSERT INTO org_accounts (org,username,role,facility,active,salt,password)
VALUES ($1,'admin','admin','',true,$2,$3) ON CONFLICT DO NOTHING`, local.ID, salt, passwordHash(adminPassword, salt))
	return store, err
}

func randomBytes(size int) []byte {
	value := make([]byte, size)
	rand.Read(value)
	return value
}

func passwordHash(password string, salt []byte) []byte {
	key, err := pbkdf2.Key(sha256.New, password, salt, 600_000, 32)
	if err != nil {
		panic(err) // Fixed parameters satisfy the standard library's constraints.
	}
	return key
}

func secret() string { return base64.RawURLEncoding.EncodeToString(randomBytes(32)) }

func (s *Store) Login(ctx context.Context, user, password string) (Account, string, error) {
	var a Account
	if !usernamePattern.MatchString(user) || len(password) > 256 {
		return a, "", ErrCredentials
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return a, "", err
	}
	defer tx.Rollback(ctx)
	salt, hash := make([]byte, 16), make([]byte, 32)
	err = tx.QueryRow(ctx, `SELECT username,role,facility,active,salt,password
FROM org_accounts WHERE org=$1 AND username=$2 FOR SHARE`, s.ID, user).
		Scan(&a.Username, &a.Role, &a.Facility, &a.Active, &salt, &hash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return a, "", err
	}
	if subtle.ConstantTimeCompare(passwordHash(password, salt), hash) != 1 || !a.Active {
		return a, "", ErrCredentials
	}
	token := secret()
	digest := sha256.Sum256([]byte(token))
	if _, err = tx.Exec(ctx, `DELETE FROM org_sessions WHERE org=$1 AND username=$2 AND expires_at<=now()`, s.ID, user); err != nil {
		return a, "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO org_sessions (org,username,token,expires_at)
VALUES ($1,$2,$3,now() + interval '8 hours')`, s.ID, user, digest[:])
	if err != nil {
		return a, "", err
	}
	return a, token, tx.Commit(ctx)
}

func (s *Store) Account(ctx context.Context, token string) (Account, error) {
	var a Account
	if len(token) != 43 {
		return a, ErrCredentials
	}
	digest := sha256.Sum256([]byte(token))
	err := s.db.QueryRow(ctx, `SELECT a.username,a.role,a.facility,a.active FROM org_sessions s
JOIN org_accounts a USING (org,username) WHERE s.org=$1 AND s.token=$2 AND s.expires_at>now() AND a.active`,
		s.ID, digest[:]).Scan(&a.Username, &a.Role, &a.Facility, &a.Active)
	if errors.Is(err, pgx.ErrNoRows) {
		err = ErrCredentials
	}
	return a, err
}

func (s *Store) Logout(ctx context.Context, token string) error {
	digest := sha256.Sum256([]byte(token))
	_, err := s.db.Exec(ctx, `DELETE FROM org_sessions WHERE org=$1 AND token=$2`, s.ID, digest[:])
	return err
}

func (s *Store) Accounts(ctx context.Context) ([]Account, error) {
	rows, err := s.db.Query(ctx, `SELECT username,role,facility,active FROM org_accounts WHERE org=$1 ORDER BY username`, s.ID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Account])
}

func (s *Store) validAssignment(a Assignment) bool {
	switch a.Role {
	case "dispatch", "reviewer", "adjudicator":
		return a.Facility == ""
	case "reporter":
		return s.Owners[a.Facility] == s.ID
	default:
		return false
	}
}

func (s *Store) Invite(ctx context.Context, user string, a Assignment) (string, error) {
	if !usernamePattern.MatchString(user) || !a.Active || !s.validAssignment(a) {
		return "", movement.ErrInvalid
	}
	password, salt := secret(), randomBytes(16)
	tag, err := s.db.Exec(ctx, `INSERT INTO org_accounts (org,username,role,facility,active,salt,password)
VALUES ($1,$2,$3,$4,true,$5,$6) ON CONFLICT DO NOTHING`, s.ID, user, a.Role, a.Facility, salt, passwordHash(password, salt))
	if err == nil && tag.RowsAffected() == 0 {
		err = ErrAccountExists
	}
	return password, err
}

var ErrAccountExists = errors.New("username already exists")

func (s *Store) Assign(ctx context.Context, user string, a Assignment) error {
	if user == "admin" || !s.validAssignment(a) {
		return movement.ErrInvalid
	}
	tx, err := s.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE org_accounts SET role=$3,facility=$4,active=$5 WHERE org=$1 AND username=$2`,
		s.ID, user, a.Role, a.Facility, a.Active)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return movement.ErrMissing
	}
	if _, err := tx.Exec(ctx, `DELETE FROM org_sessions WHERE org=$1 AND username=$2`, s.ID, user); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
