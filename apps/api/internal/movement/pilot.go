package movement

const (
	depotOrg    = "depot-org"
	terminalOrg = "terminal-org"
	seaportOrg  = "seaport-org"
)

var facilityOrganizations = map[string]string{
	depot.ID: depotOrg, terminal.ID: terminalOrg, seaport.ID: seaportOrg,
}

// PilotActors maps demo credential names to the same facilities used for
// planning and gate authorization. Each call returns a fresh directory.
func PilotActors() map[string]Actor {
	return map[string]Actor{
		"DISPATCH":   {ID: "dispatcher", Organization: "pilot-dispatch", Role: "dispatch"},
		"DEPOT":      {ID: "depot-1", Organization: depotOrg, Facility: depot.ID, Role: "reporter"},
		"TERMINAL":   {ID: "terminal-1", Organization: terminalOrg, Facility: terminal.ID, Role: "reporter"},
		"SUPERVISOR": {ID: "terminal-2", Organization: terminalOrg, Facility: terminal.ID, Role: "reporter"},
		"OPS":        {ID: "operations", Organization: "pilot-ops", Role: "reviewer"},
	}
}

func SeaportActor() Actor {
	return Actor{ID: "seaport-1", Organization: seaportOrg, Facility: seaport.ID, Role: "reporter"}
}
