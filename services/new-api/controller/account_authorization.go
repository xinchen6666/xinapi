package controller

import (
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/dto"
	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

func normalizeCprAuthorizationEgress(accountID string, mode, sourceID, nodeID, proxyID *string) bool {
	if accountID != "" && !validAccountEgressAccountID(accountID) {
		return false
	}
	if *mode == "" {
		if accountID != "" && *sourceID == "" && *nodeID == "" && *proxyID == "" {
			return true
		}
		*mode = "subscription_node"
	}
	switch *mode {
	case "direct":
		return *sourceID == "" && *nodeID == "" && *proxyID == ""
	case "subscription_node":
		return *proxyID == "" && canonicalAccountEgressUUID(sourceID) && canonicalAccountEgressUUID(nodeID)
	case "custom_proxy":
		return *sourceID == "" && *nodeID == "" && *proxyID != "" && len(*proxyID) <= 256 &&
			!strings.ContainsFunc(*proxyID, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) })
	default:
		return false
	}
}

func CreateAccountAuthorizationProxy(c *gin.Context) {
	identity, ok := cprOAuthIdentity(c)
	if !ok {
		return
	}
	var input dto.AccountAuthorizationProxyCreate
	if !decodeAccountEgressCommand(c, &input, 16<<10) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.ProxyURL = strings.TrimSpace(input.ProxyURL)
	if input.Name == "" || utf8.RuneCountInString(input.Name) > 100 || strings.ContainsFunc(input.Name, unicode.IsControl) ||
		input.ProxyURL == "" || len(input.ProxyURL) > 4096 || strings.ContainsFunc(input.ProxyURL, unicode.IsControl) || strings.ContainsAny(input.ProxyURL, "?#") {
		invalidAccountEgressRequest(c)
		return
	}
	proxy, err := url.Parse(input.ProxyURL)
	if err != nil || proxy.Hostname() == "" || proxy.Opaque != "" || (proxy.Path != "" && proxy.Path != "/") || (proxy.RawPath != "" && proxy.RawPath != "/") {
		invalidAccountEgressRequest(c)
		return
	}
	switch strings.ToLower(proxy.Scheme) {
	case "http", "https":
	case "socks5", "socks5h":
		if proxy.Port() == "" {
			invalidAccountEgressRequest(c)
			return
		}
	default:
		invalidAccountEgressRequest(c)
		return
	}
	if port := proxy.Port(); port != "" {
		number, err := strconv.ParseUint(port, 10, 16)
		if err != nil || number == 0 {
			invalidAccountEgressRequest(c)
			return
		}
	}
	data, err := service.CreateCprAccountAuthorizationProxy(c.Request.Context(), identity, input)
	input.ProxyURL = ""
	cprOAuthResponse(c, data, err)
	result, code := "success", ""
	if err != nil {
		result, code = accountEgressErrorOutcome(err)
	}
	accountEgressAudit(c, "account_authorization.proxy_create", "proxy", data.ID, "", result, code)
}

func LoginCprAccount(c *gin.Context) {
	identity, ok := cprOAuthIdentity(c)
	if !ok {
		return
	}
	var input service.CprAccountLoginInput
	if !decodeAccountEgressCommand(c, &input, 16<<10) {
		return
	}
	input.Name = strings.TrimSpace(input.Name)
	input.Email = strings.TrimSpace(input.Email)
	input.TOTPSecret = strings.TrimSpace(input.TOTPSecret)
	if input.Provider != "openai" || input.Name == "" || utf8.RuneCountInString(input.Name) > 100 || strings.ContainsFunc(input.Name, unicode.IsControl) ||
		utf8.RuneCountInString(input.Email) < 3 || utf8.RuneCountInString(input.Email) > 254 || !strings.Contains(input.Email, "@") ||
		strings.ContainsFunc(input.Email, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) ||
		input.Password == "" || utf8.RuneCountInString(input.Password) > 1024 || strings.ContainsAny(input.Password, "\r\n\x00") ||
		utf8.RuneCountInString(input.TOTPSecret) > 256 || strings.ContainsFunc(input.TOTPSecret, unicode.IsControl) {
		cprOAuthInvalid(c)
		return
	}
	if !normalizeCprAuthorizationEgress(input.AccountID, &input.EgressMode, &input.SourceID, &input.NodeID, &input.ProxyID) {
		cprOAuthInvalid(c)
		return
	}
	view, err := service.LoginCprAccount(c.Request.Context(), identity, input)
	input = service.CprAccountLoginInput{}
	cprOAuthResponse(c, view, err)
	accountEgressOAuthAudit(c, "login", "", view, err)
}

func UpdateAccountAuthorizationEgress(c *gin.Context) {
	identity, ok := cprOAuthIdentity(c)
	if !ok {
		return
	}
	var input dto.AccountAuthorizationEgress
	if !decodeAccountEgressCommand(c, &input, 16<<10) {
		return
	}
	if input.AccountID == "" || input.EgressMode == "" || !normalizeCprAuthorizationEgress(input.AccountID, &input.EgressMode, &input.SourceID, &input.NodeID, &input.ProxyID) {
		invalidAccountEgressRequest(c)
		return
	}
	data, err := service.UpdateCprAccountAuthorizationEgress(c.Request.Context(), identity, input)
	cprOAuthResponse(c, data, err)
	result, code := "success", ""
	if err != nil {
		result, code = accountEgressErrorOutcome(err)
	}
	accountEgressAudit(c, "account_authorization.egress", "account", input.AccountID, "", result, code)
}

func ExportAccountAuthorization(c *gin.Context) {
	identity, ok := cprOAuthIdentity(c)
	if !ok {
		return
	}
	var input dto.AccountAuthorizationExport
	if !decodeAccountEgressCommand(c, &input, 32<<10) {
		return
	}
	if len(input.AccountIDs) == 0 || len(input.AccountIDs) > 200 {
		invalidAccountEgressRequest(c)
		return
	}
	seen := make(map[string]struct{}, len(input.AccountIDs))
	for _, id := range input.AccountIDs {
		if !validAccountEgressAccountID(id) || strings.ContainsAny(id, "/\\,") {
			invalidAccountEgressRequest(c)
			return
		}
		if _, exists := seen[id]; exists {
			invalidAccountEgressRequest(c)
			return
		}
		seen[id] = struct{}{}
	}
	switch input.Format {
	case "access_token", "refresh_token", "json", "sub2api", "codex", "cpa_zip":
	default:
		invalidAccountEgressRequest(c)
		return
	}
	file, err := service.ExportCprAccountAuthorization(c.Request.Context(), identity, input)
	if err != nil {
		cprOAuthResponse(c, nil, err)
		result, code := accountEgressErrorOutcome(err)
		accountEgressAudit(c, "account_authorization.export", "account", "", "", result, code, input)
		return
	}
	defer clear(file.Body)
	c.Header("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": file.Name}))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, file.ContentType, file.Body)
	accountEgressAudit(c, "account_authorization.export", "account", "", "", "success", "", input)
}
