package service

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// CPRAccountExportBundle 接收 CPR 专用敏感导出结果，普通详情继续使用脱敏 DTO。
type CPRAccountExportBundle struct {
	ExportedAt string `json:"exportedAt"`
	Documents  []struct {
		Provider string          `json:"provider"`
		Document json.RawMessage `json:"document"`
	} `json:"documents"`
}

// CPRAccountExportFile 仅供已认证的下载操作使用，正文保持在本次请求内存中。
type CPRAccountExportFile struct {
	Name        string
	ContentType string
	Body        []byte
}

// CPRExportAccount 按 Provider 的公开导出合同读取所选账号的令牌字段。
type CPRExportAccount struct {
	ID                   string `json:"id"`
	Email                string `json:"email"`
	Label                string `json:"label"`
	AccountID            string `json:"accountId"`
	PlanType             string `json:"planType"`
	AccessToken          string `json:"accessToken"`
	RefreshToken         string `json:"refreshToken"`
	IDToken              string `json:"idToken"`
	AccessTokenExpiresAt string `json:"accessTokenExpiresAt"`
	OAuthClientID        string `json:"oauthClientId"`
	OAuthScope           string `json:"oauthScope"`
}

// FormatCPRAccountExport 仅转换管理员所选账号的导出结构，认证与令牌用途由上游事实决定。
func FormatCPRAccountExport(bundle CPRAccountExportBundle, selectedIDs []string, format string) (CPRAccountExportFile, error) {
	var result CPRAccountExportFile
	switch format {
	case "access_token", "refresh_token", "json", "sub2api", "codex", "cpa_zip":
	default:
		return result, accountExportFormatError("account_export_format_invalid")
	}
	if len(selectedIDs) == 0 || len(selectedIDs) > 200 {
		return result, accountExportFormatError("account_export_selection_invalid")
	}
	wanted := make(map[string]bool, len(selectedIDs))
	for _, id := range selectedIDs {
		if !strings.HasPrefix(id, "acct_") || len(id) > 128 || len(id) == len("acct_") || strings.ContainsAny(id, "/\\,\r\n\x00") || strings.ContainsFunc(id, func(r rune) bool { return r <= ' ' }) {
			return result, accountExportFormatError("account_export_selection_invalid")
		}
		if _, exists := wanted[id]; exists {
			return result, accountExportFormatError("account_export_selection_invalid")
		}
		wanted[id] = false
	}
	accountsByID := make(map[string]CPRExportAccount, len(selectedIDs))
	for _, document := range bundle.Documents {
		if document.Provider != "openai" {
			return result, accountExportFormatError("account_export_provider_unsupported")
		}
		var decoded struct {
			Accounts []CPRExportAccount `json:"accounts"`
		}
		if err := common.Unmarshal(document.Document, &decoded); err != nil {
			return result, ErrAccountEgressUnavailable
		}
		for _, account := range decoded.Accounts {
			seen, exists := wanted[account.ID]
			if !exists || seen || account.AccessToken == "" {
				return result, accountExportFormatError("account_export_selection_mismatch")
			}
			for _, token := range []string{account.AccessToken, account.RefreshToken, account.IDToken} {
				if strings.ContainsAny(token, "\r\n\x00") {
					return result, ErrAccountEgressUnavailable
				}
			}
			wanted[account.ID] = true
			accountsByID[account.ID] = account
		}
	}
	accounts := make([]CPRExportAccount, 0, len(selectedIDs))
	for _, id := range selectedIDs {
		account, exists := accountsByID[id]
		if !exists {
			return result, accountExportFormatError("account_export_selection_mismatch")
		}
		accounts = append(accounts, account)
	}
	stamp, err := time.Parse(time.RFC3339, bundle.ExportedAt)
	if err != nil {
		return result, ErrAccountEgressUnavailable
	}
	baseName := "accounts-" + stamp.UTC().Format("20060102-150405")
	result = CPRAccountExportFile{Name: baseName + ".json", ContentType: "application/json"}
	var value any
	switch format {
	case "access_token", "refresh_token":
		lines := make([]string, 0, len(accounts))
		for _, account := range accounts {
			token := account.AccessToken
			if format == "refresh_token" {
				token = account.RefreshToken
			}
			if token == "" {
				return CPRAccountExportFile{}, accountExportFormatError("account_export_fields_missing")
			}
			lines = append(lines, token)
		}
		result.Name = baseName + "-" + format + ".txt"
		result.ContentType = "text/plain; charset=utf-8"
		result.Body = []byte(strings.Join(lines, "\n") + "\n")
		return result, nil
	case "json":
		items := make([]map[string]any, 0, len(accounts))
		for _, account := range accounts {
			items = append(items, map[string]any{
				"id": account.ID, "email": account.Email, "name": account.Label,
				"provider": "openai", "account_id": account.AccountID,
				"client_id": account.OAuthClientID, "scope": account.OAuthScope,
				"access_token": account.AccessToken, "refresh_token": account.RefreshToken,
				"id_token": account.IDToken, "expires_at": account.AccessTokenExpiresAt,
			})
		}
		value = map[string]any{"version": 1, "exported_at": bundle.ExportedAt, "accounts": items}
	case "sub2api":
		items := make([]map[string]any, 0, len(accounts))
		for _, account := range accounts {
			credentials := map[string]any{
				"access_token": account.AccessToken, "email": account.Email,
				"chatgpt_account_id": account.AccountID, "plan_type": account.PlanType,
			}
			if account.RefreshToken != "" {
				credentials["refresh_token"] = account.RefreshToken
			}
			if account.IDToken != "" {
				credentials["id_token"] = account.IDToken
			}
			if account.OAuthClientID != "" {
				credentials["client_id"] = account.OAuthClientID
			}
			if account.AccessTokenExpiresAt != "" {
				expires, err := time.Parse(time.RFC3339, account.AccessTokenExpiresAt)
				if err != nil {
					return CPRAccountExportFile{}, ErrAccountEgressUnavailable
				}
				credentials["expires_at"] = expires.UTC().Format(time.RFC3339)
			}
			name := account.Label
			if name == "" {
				name = account.ID
			}
			items = append(items, map[string]any{"name": name, "platform": "openai", "type": "oauth", "credentials": credentials})
		}
		result.Name = baseName + "-sub2api.json"
		value = map[string]any{"type": "sub2api-data", "version": 1, "exported_at": bundle.ExportedAt, "proxies": []any{}, "accounts": items}
	case "codex", "cpa_zip":
		if format == "codex" && len(accounts) != 1 {
			return CPRAccountExportFile{}, accountExportFormatError("account_export_single_account_required")
		}
		for _, account := range accounts {
			if account.IDToken == "" || account.RefreshToken == "" || account.AccountID == "" {
				return CPRAccountExportFile{}, accountExportFormatError("account_export_fields_missing")
			}
			if account.OAuthClientID != "app_EMoamEEZ73f0CkXaXp7hrann" {
				return CPRAccountExportFile{}, accountExportFormatError("account_export_client_incompatible")
			}
		}
		if format == "codex" {
			account := accounts[0]
			result.Name = "auth.json"
			value = map[string]any{"auth_mode": "chatgpt", "OPENAI_API_KEY": nil, "tokens": map[string]any{
				"access_token": account.AccessToken, "refresh_token": account.RefreshToken,
				"id_token": account.IDToken, "account_id": account.AccountID,
			}}
			break
		}
		var archive bytes.Buffer
		writer := zip.NewWriter(&archive)
		for i, account := range accounts {
			entry, err := writer.Create(fmt.Sprintf("account-%03d.json", i+1))
			if err != nil {
				_ = writer.Close()
				return CPRAccountExportFile{}, ErrAccountEgressUnavailable
			}
			body, err := common.Marshal(map[string]any{
				"type": "codex", "email": account.Email, "account_id": account.AccountID,
				"access_token": account.AccessToken, "refresh_token": account.RefreshToken,
				"id_token": account.IDToken, "expired": account.AccessTokenExpiresAt,
			})
			if err != nil {
				_ = writer.Close()
				return CPRAccountExportFile{}, ErrAccountEgressUnavailable
			}
			if _, err := entry.Write(body); err != nil {
				_ = writer.Close()
				return CPRAccountExportFile{}, ErrAccountEgressUnavailable
			}
		}
		if err := writer.Close(); err != nil {
			return CPRAccountExportFile{}, ErrAccountEgressUnavailable
		}
		result.Name = baseName + "-cpa.zip"
		result.ContentType = "application/zip"
		result.Body = archive.Bytes()
		return result, nil
	}
	result.Body, err = common.Marshal(value)
	if err != nil {
		return CPRAccountExportFile{}, ErrAccountEgressUnavailable
	}
	return result, nil
}

func accountExportFormatError(code string) error {
	message := "Choose a supported account export format."
	switch code {
	case "account_export_selection_invalid":
		message = "Choose between 1 and 200 distinct accounts."
	case "account_export_provider_unsupported":
		message = "This export format supports OpenAI accounts."
	case "account_export_selection_mismatch":
		message = "The exported accounts differ from the selected accounts. Refresh the account list."
	case "account_export_fields_missing":
		message = "The selected format requires additional token fields. Choose token JSON to export the available credentials."
	case "account_export_single_account_required":
		message = "Choose one account for Codex JSON, or CPA ZIP for multiple accounts."
	case "account_export_client_incompatible":
		message = "Codex export requires credentials issued to the Codex OAuth client."
	}
	return &CPRManagementError{Status: http.StatusBadRequest, Code: code, Message: message}
}
