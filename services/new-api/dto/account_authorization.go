package dto

// AccountAuthorizationEgress contains only the administrator's saved egress selection.
type AccountAuthorizationEgress struct {
	AccountID  string `json:"account_id"`
	EgressMode string `json:"egress_mode"`
	SourceID   string `json:"source_id,omitempty"`
	NodeID     string `json:"node_id,omitempty"`
	ProxyID    string `json:"proxy_id,omitempty"`
}

type AccountAuthorizationEgressReceipt struct {
	AccountID       string `json:"account_id"`
	EgressMode      string `json:"egress_mode"`
	ProxyID         string `json:"proxy_id,omitempty"`
	RouteGeneration uint64 `json:"route_generation"`
	ConfigRevision  uint64 `json:"config_revision"`
}

type AccountAuthorizationExport struct {
	AccountIDs []string `json:"account_ids"`
	Format     string   `json:"format"`
}

// Proxy credentials are forwarded once; the public receipt contains the saved selector only.
type AccountAuthorizationProxyCreate struct {
	Name     string `json:"name"`
	ProxyURL string `json:"proxy_url"`
}

type AccountAuthorizationProxyReceipt struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}
