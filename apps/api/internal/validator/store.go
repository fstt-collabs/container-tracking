package validator

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

type store struct{ dir string }

func (s store) path(kind string, height uint64) string {
	return filepath.Join(s.dir, fmt.Sprintf("%s-%020d.json", kind, height))
}

func readRecord[T any](path string) (*T, error) {
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var result T
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	return &result, nil
}

// storeOnce publishes a durable, complete record without replacing an existing
// one. Even a concurrent process using the same directory cannot overwrite a vote.
func storeOnce(path string, record any) error {
	dir := filepath.Dir(path)
	file, err := os.CreateTemp(dir, ".pending-")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err := json.NewEncoder(file).Encode(record); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Link(file.Name(), path); err != nil && !errors.Is(err, os.ErrExist) {
		return err
	}
	return syncDirectory(dir)
}

func syncDirectory(path string) error {
	dir, err := os.Open(path)
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}
