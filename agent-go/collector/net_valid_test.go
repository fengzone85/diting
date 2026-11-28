package collector

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNetValidJSON(t *testing.T) {
	invalid := false
	valid := true
	cases := []struct {
		name  string
		value *bool
		want  string
	}{
		{"legacy omitted", nil, ""},
		{"invalid false emitted", &invalid, `"net_valid":false`},
		{"valid true emitted", &valid, `"net_valid":true`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			data, err := json.Marshal(Metrics{NetValid: tc.value})
			if err != nil {
				t.Fatal(err)
			}
			got := string(data)
			if tc.want == "" {
				if strings.Contains(got, "net_valid") {
					t.Fatalf("nil net_valid must be omitted: %s", got)
				}
			} else if !strings.Contains(got, tc.want) {
				t.Fatalf("missing %s in %s", tc.want, got)
			}
		})
	}
}
