package service

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
)

func validateAccountAuthorizationPermission(identity AuthIdentity, permission authz.Permission) error {
	_, user, err := ValidateLoginSession(identity)
	if err != nil {
		return err
	}
	if !authz.Can(identity.UserID, user.Role, permission) {
		return model.ErrCprOAuthForbidden
	}
	return nil
}

func CreateCprAccountAuthorizationProxy(ctx context.Context, identity AuthIdentity, input dto.AccountAuthorizationProxyCreate) (dto.AccountAuthorizationProxyReceipt, error) {
	defer func() { input.ProxyURL = "" }()
	if err := validateAccountAuthorizationPermission(identity, authz.AccountEgressManageEgress); err != nil {
		return dto.AccountAuthorizationProxyReceipt{}, err
	}
	command := []struct {
		Name                    string `json:"name"`
		ProxyURL                string `json:"proxyUrl"`
		MaxWebsocketConnections uint32 `json:"maxWebsocketConnections"`
		AutoLocation            bool   `json:"autoLocation"`
	}{{Name: input.Name, ProxyURL: input.ProxyURL}}
	defer func() { command[0].ProxyURL = "" }()
	items, err := cprManagementData[[]struct {
		Status string `json:"status"`
		Data   *struct {
			Record         dto.AccountAuthorizationProxyReceipt `json:"record"`
			ConfigRevision uint64                               `json:"configRevision"`
		} `json:"data"`
		HTTPStatus int `json:"httpStatus"`
		Code       int `json:"code"`
	}](ctx, http.MethodPost, "/api/admin/proxies/create", nil, command, cprManagementWriteTimeout)
	if err != nil {
		return dto.AccountAuthorizationProxyReceipt{}, err
	}
	if len(items) != 1 {
		return dto.AccountAuthorizationProxyReceipt{}, unknownCPRManagementResult()
	}
	item := items[0]
	if item.Status == "failed" {
		if item.Code == 50202 || item.HTTPStatus < 400 || item.HTTPStatus > 599 {
			return dto.AccountAuthorizationProxyReceipt{}, unknownCPRManagementResult()
		}
		response := &http.Response{StatusCode: item.HTTPStatus, Body: http.NoBody}
		return dto.AccountAuthorizationProxyReceipt{}, cprManagementFailure(response, http.MethodPost, "/api/admin/proxies/create")
	}
	if item.Status != "succeeded" || item.Data == nil || item.Data.ConfigRevision == 0 || item.Data.Record.ID == "" || item.Data.Record.Name != input.Name {
		return dto.AccountAuthorizationProxyReceipt{}, unknownCPRManagementResult()
	}
	return item.Data.Record, nil
}

func UpdateCprAccountAuthorizationEgress(ctx context.Context, identity AuthIdentity, input dto.AccountAuthorizationEgress) (dto.AccountAuthorizationEgressReceipt, error) {
	if err := validateAccountAuthorizationPermission(identity, authz.AccountEgressManageEgress); err != nil {
		return dto.AccountAuthorizationEgressReceipt{}, err
	}
	result, err := cprManagementData[dto.AccountAuthorizationEgressReceipt](ctx, http.MethodPost, "/api/admin/accounts/egress", nil, input, cprManagementEngineTimeout)
	if err != nil {
		return result, err
	}
	if result.AccountID != input.AccountID || result.EgressMode != input.EgressMode || result.RouteGeneration == 0 || result.ConfigRevision == 0 ||
		(input.EgressMode == "direct" && result.ProxyID != "") || (input.EgressMode == "custom_proxy" && result.ProxyID != input.ProxyID) ||
		(input.EgressMode == "subscription_node" && result.ProxyID == "") {
		return dto.AccountAuthorizationEgressReceipt{}, unknownCPRManagementResult()
	}
	return result, nil
}

// Export uses CPR's dedicated sensitive endpoint; ordinary account reads retain their safe DTOs.
func ExportCprAccountAuthorization(ctx context.Context, identity AuthIdentity, input dto.AccountAuthorizationExport) (CPRAccountExportFile, error) {
	var result CPRAccountExportFile
	if err := validateAccountAuthorizationPermission(identity, authz.AccountEgressAuthorize); err != nil {
		return result, err
	}
	ctx, cancel := context.WithTimeout(ctx, cprManagementReadTimeout)
	defer cancel()
	query := url.Values{
		"accountIds":           {strings.Join(input.AccountIDs, ",")},
		"confirm":              {"export_sensitive_accounts"},
		"authorization_center": {"true"},
	}
	response, err := sendCPRAdmin(ctx, cprReadOnlyClient, http.MethodGet, "/api/admin/accounts/export", query, nil)
	if err != nil {
		return result, err
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return result, cprManagementFailure(response, http.MethodGet, "/api/admin/accounts/export")
	}
	var envelope struct {
		Code int                     `json:"code"`
		Data *CPRAccountExportBundle `json:"data"`
	}
	body := &io.LimitedReader{R: response.Body, N: (16 << 20) + 1}
	if err := common.DecodeJsonBody(body, &envelope); err != nil || body.N == 0 || envelope.Code != http.StatusOK || envelope.Data == nil {
		return result, ErrAccountEgressUnavailable
	}
	if err := validateAccountAuthorizationPermission(identity, authz.AccountEgressAuthorize); err != nil {
		return result, err
	}
	return FormatCPRAccountExport(*envelope.Data, input.AccountIDs, input.Format)
}
