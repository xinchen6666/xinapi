package service

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/QuantumNous/new-api/model"
	"github.com/google/uuid"
)

const cprAccountLoginTimeout = 180 * time.Second

var cprAccountLoginClient = &http.Client{
	Timeout:       cprAccountLoginTimeout,
	Transport:     &http.Transport{Proxy: nil, MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second, ResponseHeaderTimeout: cprAccountLoginTimeout - 5*time.Second},
	CheckRedirect: cprMutationClient.CheckRedirect,
}

// Token 导入的明文仅用于一次固定 CPR 请求，持久记录沿用脱敏授权回执
type CprTokenImportInput struct {
	Provider      string          `json:"provider"`
	Name          string          `json:"name"`
	AccountID     string          `json:"account_id,omitempty"`
	EgressMode    string          `json:"egress_mode,omitempty"`
	SourceID      string          `json:"source_id,omitempty"`
	NodeID        string          `json:"node_id,omitempty"`
	ProxyID       string          `json:"proxy_id,omitempty"`
	AccessToken   string          `json:"access_token,omitempty"`
	RefreshToken  string          `json:"refresh_token,omitempty"`
	IDToken       string          `json:"id_token,omitempty"`
	OAuthClientID string          `json:"oauth_client_id,omitempty"`
	OAuthScope    string          `json:"oauth_scope,omitempty"`
	Data          json.RawMessage `json:"data,omitempty"`
	APIKey        string          `json:"api_key,omitempty"`
}

func (input *CprTokenImportInput) clearCredentials() {
	input.AccessToken = ""
	input.RefreshToken = ""
	input.IDToken = ""
	input.OAuthClientID = ""
	input.OAuthScope = ""
	clear(input.Data)
	input.Data = nil
	input.APIKey = ""
}

type CprAccountLoginInput struct {
	CprOAuthStartInput
	Email      string `json:"email"`
	Password   string `json:"password"`
	TOTPSecret string `json:"totp_secret,omitempty"`
}

func (input *CprAccountLoginInput) clearCredentials() {
	input.Email = ""
	input.Password = ""
	input.TOTPSecret = ""
}

func createCprCredentialOperation(identity AuthIdentity, input CprOAuthStartInput, kind string) (*model.CprOAuthOperation, error) {
	now := time.Now().Unix()
	operation := &model.CprOAuthOperation{OperationID: uuid.NewString(), UserID: identity.UserID, SessionID: identity.SessionID, UserAuthVersion: identity.UserAuthVersion, SessionVersion: identity.SessionVersion, Provider: input.Provider, Name: input.Name, TargetAccountID: input.AccountID, AccountID: input.AccountID, SourceID: input.SourceID, NodeID: input.NodeID, ProxyID: input.ProxyID, ExpiresAt: now + 15*60, Status: "unknown", AttemptKind: kind, AttemptAt: now, CreatedAt: now, UpdatedAt: now, Revision: 1}
	if err := model.CreateCprOAuthOperation(identity, operation, cprOAuthPermission); err != nil {
		return nil, err
	}
	return operation, nil
}

func ImportCprAccountToken(ctx context.Context, identity AuthIdentity, input CprTokenImportInput) (CprOAuthView, error) {
	defer input.clearCredentials()
	selection := CprOAuthStartInput{Provider: input.Provider, Name: input.Name, AccountID: input.AccountID, EgressMode: input.EgressMode, SourceID: input.SourceID, NodeID: input.NodeID, ProxyID: input.ProxyID}
	operation, err := createCprCredentialOperation(identity, selection, "token_import")
	if err != nil {
		return CprOAuthView{}, err
	}
	payload := struct {
		OperationID string `json:"operation_id"`
		CprTokenImportInput
	}{OperationID: operation.OperationID, CprTokenImportInput: input}
	defer payload.clearCredentials()
	return submitCprCredentialOperation(ctx, operation, "/import-token", payload)
}

func LoginCprAccount(ctx context.Context, identity AuthIdentity, input CprAccountLoginInput) (CprOAuthView, error) {
	defer input.clearCredentials()
	operation, err := createCprCredentialOperation(identity, input.CprOAuthStartInput, "login")
	if err != nil {
		return CprOAuthView{}, err
	}
	payload := struct {
		OperationID string `json:"operation_id"`
		CprAccountLoginInput
	}{OperationID: operation.OperationID, CprAccountLoginInput: input}
	defer payload.clearCredentials()
	return submitCprCredentialOperation(ctx, operation, "/login", payload)
}

func submitCprCredentialOperation(ctx context.Context, operation *model.CprOAuthOperation, path string, payload any) (CprOAuthView, error) {
	timeout := 90 * time.Second
	if path == "/login" {
		timeout = cprAccountLoginTimeout
	}
	remoteCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), timeout)
	defer cancel()
	receipt, err := cprOAuthRequest(remoteCtx, http.MethodPost, path, nil, payload)
	if err != nil {
		return recoverCprOAuthSend(remoteCtx, operation, err)
	}
	view, _ := cprOAuthApplyReceipt(operation, receipt, false)
	saved, err := model.SaveCprOAuthReceipt(operation)
	if err != nil {
		return CprOAuthView{}, err
	}
	if !saved {
		return CprOAuthView{}, model.ErrCprOAuthConflict
	}
	return view, nil
}
