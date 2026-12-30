using System;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;

namespace Adsos.Sdk.Core
{
    /// <summary>
    /// AdsOS 4.0 Unity pure engine-free SDK core.
    /// Targets 4.0 endpoints: /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
    /// /v1/reservations/release, /v1/public/ad-feedback, /v1/public/cmp/receipt with
    /// server-signed tracker proofs (rid, exp, sig), strict consent propagation,
    /// passback sanitization, and guarded deep-link fallback.
    /// </summary>
    public static class AdsosCore
    {
        public const string PathAdRequest = "/v1/ad/request";
        public const string PathEventsBatch = "/v1/events/batch";
        public const string PathVast = "/v1/vast";
        public const string PathVmap = "/v1/vmap";
        public const string PathVastEvent = "/v1/vast/event";
        public const string PathReservationRelease = "/v1/reservations/release";
        public const string PathAdFeedback = "/v1/public/ad-feedback";
        public const string PathCmpReceipt = "/v1/public/cmp/receipt";
        public const string PathAttestationChallenge = "/v1/attestation/challenge";
        public const string PathAttestationVerify = "/v1/attestation/verify";
        public const string PathSdkConfig = "/v1/sdk/config";

        private static readonly Regex ScriptTagRegex = new Regex("<script\\b[^>]*>[\\s\\S]*?</script>", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex InlineHandlerRegex = new Regex("\\s+on[a-z]+\\s*=\\s*(\"[^\"]*\"|'[^']*'|[^\\s>]+)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
        private static readonly Regex UnsafeUriRegex = new Regex("(javascript|vbscript)\\s*:", RegexOptions.IgnoreCase | RegexOptions.Compiled);

        public static string SanitizePassbackHtml(string rawHtml)
        {
            if (string.IsNullOrEmpty(rawHtml)) return "";
            var s = ScriptTagRegex.Replace(rawHtml, "");
            s = InlineHandlerRegex.Replace(s, "");
            s = UnsafeUriRegex.Replace(s, "about:blank#");
            return s;
        }

        public static string BuildConsentJson(ConsentData c)
        {
            var sb = new StringBuilder("{");
            sb.Append("\"region\":\"").Append(JsonEscape(c?.region ?? "NONE")).Append("\"");
            if (!string.IsNullOrEmpty(c?.tcf)) sb.Append(",\"tcf\":\"").Append(JsonEscape(c.tcf)).Append("\"");
            if (!string.IsNullOrEmpty(c?.gpp)) sb.Append(",\"gpp\":\"").Append(JsonEscape(c.gpp)).Append("\"");
            if (!string.IsNullOrEmpty(c?.gppSid)) sb.Append(",\"gppSid\":\"").Append(JsonEscape(c.gppSid)).Append("\"");
            if (!string.IsNullOrEmpty(c?.ccpa)) sb.Append(",\"ccpa\":\"").Append(JsonEscape(c.ccpa)).Append("\"");
            if (c != null && c.gpc) sb.Append(",\"gpc\":true");
            if (c?.purposeConsents != null && c.purposeConsents.Length > 0)
            {
                const string purposeConsentsKey = "purposeConsents";
                sb.Append(",\"").Append(purposeConsentsKey).Append("\":[");
                for (int i = 0; i < c.purposeConsents.Length; i++)
                {
                    if (i > 0) sb.Append(",");
                    sb.Append("\"").Append(JsonEscape(c.purposeConsents[i])).Append("\"");
                }
                sb.Append("]");
            }
            if (!string.IsNullOrEmpty(c?.consentModeV2Json)) sb.Append(",\"consentModeV2\":").Append(c.consentModeV2Json);
            if (c?.piplConsent != null) sb.Append(",\"piplConsent\":").Append(c.piplConsent.Value ? "true" : "false");
            if (c?.piplCrossBorderConsent != null) sb.Append(",\"piplCrossBorderConsent\":").Append(c.piplCrossBorderConsent.Value ? "true" : "false");
            if (c != null && c.coppaChildDirected) sb.Append(",\"coppaChildDirected\":true");
            if (c != null && c.visitorAge > 0) sb.Append(",\"visitorAge\":").Append(c.visitorAge.ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"withdrawn\":").Append((c != null && c.withdrawn) ? "true" : "false");
            sb.Append(",\"denied\":").Append((c != null && c.denied) ? "true" : "false");
            sb.Append("}");
            return sb.ToString();
        }

        public static string BuildRequestBody(
            string requestId, string siteId, string zoneId, string publisherId,
            string deviceType, string language, int? screenWidth, int? screenHeight,
            string geoCountry, ConsentData consent, string[] keywords, string userKey,
            string brandId = "", string attestationKind = null, string attestationToken = null,
            string mobileSignalsJson = null, string appId = null)
        {
            var effectiveBrand = string.IsNullOrWhiteSpace(brandId) ? "" : brandId.Trim();
            var sb = new StringBuilder("{");
            sb.Append("\"requestId\":\"").Append(JsonEscape(requestId)).Append("\",");
            if (!string.IsNullOrEmpty(effectiveBrand))
                sb.Append("\"brand_id\":\"").Append(JsonEscape(effectiveBrand)).Append("\",");
            if (!string.IsNullOrWhiteSpace(appId))
                sb.Append("\"app_id\":\"").Append(JsonEscape(appId.Trim())).Append("\",");
            sb.Append("\"siteId\":\"").Append(JsonEscape(siteId)).Append("\",");
            sb.Append("\"zoneId\":\"").Append(JsonEscape(zoneId)).Append("\",");
            if (!string.IsNullOrEmpty(publisherId))
                sb.Append("\"publisherId\":\"").Append(JsonEscape(publisherId)).Append("\",");
            if (!string.IsNullOrEmpty(userKey))
                sb.Append("\"userKey\":\"").Append(JsonEscape(userKey)).Append("\",");
            sb.Append("\"device\":{\"type\":\"").Append(JsonEscape(deviceType ?? "mobile")).Append("\",\"os\":\"unity\"");
            if (!string.IsNullOrEmpty(language))
                sb.Append(",\"language\":\"").Append(JsonEscape(language)).Append("\"");
            if (screenWidth.HasValue)
                sb.Append(",\"width\":").Append(screenWidth.Value.ToString(CultureInfo.InvariantCulture));
            if (screenHeight.HasValue)
                sb.Append(",\"height\":").Append(screenHeight.Value.ToString(CultureInfo.InvariantCulture));
            if (!string.IsNullOrEmpty(attestationKind) && !string.IsNullOrEmpty(attestationToken))
                sb.Append(",\"attestation\":{\"kind\":\"").Append(JsonEscape(attestationKind)).Append("\",\"token\":\"").Append(JsonEscape(attestationToken)).Append("\"}");
            sb.Append("},");
            if (!string.IsNullOrWhiteSpace(mobileSignalsJson))
                sb.Append("\"mobile_signals\":").Append(mobileSignalsJson.Trim()).Append(",");
            sb.Append("\"geo\":{\"country\":\"").Append(JsonEscape(geoCountry ?? "")).Append("\"},");
            sb.Append("\"consent\":").Append(BuildConsentJson(consent));
            if (keywords != null && keywords.Length > 0)
            {
                sb.Append(",\"keywords\":[");
                for (int i = 0; i < keywords.Length; i++)
                {
                    if (i > 0) sb.Append(",");
                    sb.Append("\"").Append(JsonEscape(keywords[i])).Append("\"");
                }
                sb.Append("]");
            }
            sb.Append("}");
            return sb.ToString();
        }

        public static string MapPlatformToAttestationKind(string platform)
        {
            if (string.IsNullOrWhiteSpace(platform)) return "";
            switch (platform.Trim().ToLowerInvariant())
            {
                case "android":
                case "play_integrity":
                case "google_play_integrity":
                    return "play_integrity";
                case "ios":
                case "app_attest":
                case "apple_app_attest":
                    return "app_attest";
                case "wechat":
                case "wechat_session":
                case "wechat_code2session":
                    return "wechat_session";
                case "alipay":
                case "alipay_auth":
                case "alipay_auth_token":
                    return "alipay_auth";
                case "douyin":
                case "douyin_session":
                case "douyin_tt_session":
                    return "douyin_session";
                default:
                    return platform.Trim().ToLowerInvariant();
            }
        }

        public static string LocalizedComplianceLabel(string locale, string key)
        {
            var norm = string.IsNullOrWhiteSpace(locale) ? "en" : locale.Trim().ToLowerInvariant();
            if (norm.StartsWith("zh-tw") || norm.StartsWith("zh-hk"))
            {
                if (key == "why") return "為什麼看到此廣告";
                if (key == "report") return "檢舉 / 屏蔽";
                if (key == "dns") return "請勿出售個人資訊";
                if (key == "close") return "關閉";
                return "廣告";
            }
            if (norm.StartsWith("zh"))
            {
                if (key == "why") return "为什么看到此广告";
                if (key == "report") return "举报 / 屏蔽";
                if (key == "dns") return "请勿出售个人信息";
                if (key == "close") return "关闭";
                return "广告";
            }
            if (norm.StartsWith("ja"))
            {
                if (key == "why") return "この広告について";
                if (key == "report") return "報告 / 非表示";
                if (key == "dns") return "個人情報の販売を拒否";
                if (key == "close") return "閉じる";
                return "広告";
            }
            if (norm.StartsWith("ko"))
            {
                if (key == "why") return "이 광고 정보";
                if (key == "report") return "신고 / 숨기기";
                if (key == "dns") return "개인정보 판매 거부";
                if (key == "close") return "닫기";
                return "광고";
            }
            if (norm.StartsWith("es"))
            {
                if (key == "why") return "Por qué este anuncio";
                if (key == "report") return "Reportar / Silenciar";
                if (key == "dns") return "No vender mi información";
                if (key == "close") return "Cerrar";
                return "Publicidad";
            }
            if (norm.StartsWith("pt"))
            {
                if (key == "why") return "Por que este anúncio";
                if (key == "report") return "Denunciar / Silenciar";
                if (key == "dns") return "Não vender minhas informações";
                if (key == "close") return "Fechar";
                return "Publicidade";
            }
            if (norm.StartsWith("ru"))
            {
                if (key == "why") return "Почему эта реклама";
                if (key == "report") return "Пожаловаться / Скрыть";
                if (key == "dns") return "Не продавать данные";
                if (key == "close") return "Закрыть";
                return "Реклама";
            }
            if (norm.StartsWith("de"))
            {
                if (key == "why") return "Warum diese Anzeige";
                if (key == "report") return "Melden / Stummschalten";
                if (key == "dns") return "Daten nicht verkaufen";
                if (key == "close") return "Schließen";
                return "Anzeige";
            }
            if (norm.StartsWith("fr"))
            {
                if (key == "why") return "Pourquoi cette publicité";
                if (key == "report") return "Signaler / Masquer";
                if (key == "dns") return "Ne pas vendre mes infos";
                if (key == "close") return "Fermer";
                return "Publicité";
            }
            if (key == "why") return "Why this ad";
            if (key == "report") return "Report / Mute";
            if (key == "dns") return "Do Not Sell My Info";
            if (key == "close") return "Close";
            return "Sponsored";
        }

        public static string NewRequestId(string prefix = "unity")
        {
            var ms = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            var rnd = Guid.NewGuid().ToString("N").Substring(0, 8);
            return (string.IsNullOrEmpty(prefix) ? "unity" : prefix) + "_" + ms.ToString(CultureInfo.InvariantCulture) + "_" + rnd;
        }

        public static TrackerProof ParseProof(string trackerUrl)
        {
            var proof = new TrackerProof();
            if (string.IsNullOrWhiteSpace(trackerUrl)) return proof;
            int qIdx = trackerUrl.IndexOf('?');
            if (qIdx < 0 || qIdx + 1 >= trackerUrl.Length) return proof;
            var query = trackerUrl.Substring(qIdx + 1);
            int hashIdx = query.IndexOf('#');
            if (hashIdx >= 0) query = query.Substring(0, hashIdx);
            foreach (var part in query.Split('&'))
            {
                int eq = part.IndexOf('=');
                if (eq <= 0) continue;
                var k = Uri.UnescapeDataString(part.Substring(0, eq));
                var v = Uri.UnescapeDataString(part.Substring(eq + 1));
                if (k == "rid") proof.rid = v;
                else if (k == "exp") proof.exp = v;
                else if (k == "sig") proof.sig = v;
            }
            return proof;
        }

        public static string BuildImpressionBatchBody(TrackerProof proof, bool rendered = true)
        {
            var sb = new StringBuilder("{\"events\":[{");
            sb.Append("\"request_id\":\"").Append(JsonEscape(proof?.rid ?? "")).Append("\",");
            sb.Append("\"event_type\":\"impression\",");
            sb.Append("\"exp\":\"").Append(JsonEscape(proof?.exp ?? "")).Append("\",");
            sb.Append("\"sig\":\"").Append(JsonEscape(proof?.sig ?? "")).Append("\",");
            sb.Append("\"rendered\":").Append(rendered ? "true" : "false");
            sb.Append("}]}");
            return sb.ToString();
        }

        public static string BuildViewabilityBatchBody(
            TrackerProof proof,
            int visibleRatioBps,
            long continuousVisibleMs,
            bool pageVisible = true,
            string viewAnchorSig = "",
            string firstViewableAt = "")
        {
            var sb = new StringBuilder("{\"events\":[{");
            sb.Append("\"request_id\":\"").Append(JsonEscape(proof?.rid ?? "")).Append("\",");
            sb.Append("\"event_type\":\"viewability\",");
            sb.Append("\"exp\":\"").Append(JsonEscape(proof?.exp ?? "")).Append("\",");
            sb.Append("\"sig\":\"").Append(JsonEscape(proof?.sig ?? "")).Append("\",");
            sb.Append("\"visible_ratio_bps\":").Append(visibleRatioBps.ToString(CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"continuous_visible_ms\":").Append(continuousVisibleMs.ToString(CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"page_visible\":").Append(pageVisible ? "true" : "false").Append(",");
            sb.Append("\"occluded\":false");
            if (!string.IsNullOrEmpty(viewAnchorSig))
                sb.Append(",\"view_anchor_sig\":\"").Append(JsonEscape(viewAnchorSig)).Append("\"");
            if (!string.IsNullOrEmpty(firstViewableAt))
                sb.Append(",\"first_viewable_at\":\"").Append(JsonEscape(firstViewableAt)).Append("\"");
            sb.Append("}]}");
            return sb.ToString();
        }

        public static string BuildClickBatchBody(
            TrackerProof proof,
            long timeToClickMs,
            int visibleRatioBps,
            bool pageVisible = true,
            string clickId = "")
        {
            var sb = new StringBuilder("{\"events\":[{");
            sb.Append("\"request_id\":\"").Append(JsonEscape(proof?.rid ?? "")).Append("\",");
            if (!string.IsNullOrEmpty(clickId))
                sb.Append("\"event_id\":\"").Append(JsonEscape(clickId)).Append("\",");
            sb.Append("\"event_type\":\"click\",");
            sb.Append("\"exp\":\"").Append(JsonEscape(proof?.exp ?? "")).Append("\",");
            sb.Append("\"sig\":\"").Append(JsonEscape(proof?.sig ?? "")).Append("\",");
            sb.Append("\"time_to_click_ms\":").Append(timeToClickMs.ToString(CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"visible_ratio_bps\":").Append(visibleRatioBps.ToString(CultureInfo.InvariantCulture)).Append(",");
            sb.Append("\"page_visible\":").Append(pageVisible ? "true" : "false");
            sb.Append("}]}");
            return sb.ToString();
        }

        public static string InjectClickIdQuery(string url, string clickId)
        {
            if (string.IsNullOrWhiteSpace(url) || string.IsNullOrWhiteSpace(clickId)) return url;
            if (url.IndexOf("cid=", StringComparison.OrdinalIgnoreCase) >= 0) return url;
            var sep = url.IndexOf('?') >= 0 ? "&" : "?";
            return url + sep + "cid=" + Uri.EscapeDataString(clickId.Trim());
        }

        public static DualTrackClickResolution ResolveDualTrackClick(
            string clickNavigationMode,
            string clickRedirectUrl,
            string resolvedDeepLinkUrl,
            string deepLinkUrl,
            string resolvedLandingUrl,
            string landingUrl,
            string clickId)
        {
            var mode = (clickNavigationMode ?? "").Trim().ToLowerInvariant();
            var dl = !string.IsNullOrWhiteSpace(resolvedDeepLinkUrl) ? resolvedDeepLinkUrl.Trim() : (deepLinkUrl ?? "").Trim();
            var ln = !string.IsNullOrWhiteSpace(resolvedLandingUrl) ? resolvedLandingUrl.Trim() : (landingUrl ?? "").Trim();
            var redir = (clickRedirectUrl ?? "").Trim();
            var isHttpLanding = ln.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || ln.StartsWith("http://", StringComparison.OrdinalIgnoreCase);
            if (mode == "redirect" || (string.IsNullOrEmpty(mode) && string.IsNullOrEmpty(dl) && !string.IsNullOrEmpty(redir) && isHttpLanding))
            {
                if (redir.StartsWith("https://", StringComparison.OrdinalIgnoreCase) || redir.StartsWith("http://", StringComparison.OrdinalIgnoreCase))
                {
                    return new DualTrackClickResolution
                    {
                        mode = "redirect",
                        url = redir,
                        shouldPostAsyncClick = false,
                        clickId = clickId ?? ""
                    };
                }
            }
            var safe = ResolveSafeLanding(dl, ln);
            if (string.IsNullOrEmpty(safe)) return null;
            return new DualTrackClickResolution
            {
                mode = "direct_async",
                url = InjectClickIdQuery(safe, clickId),
                shouldPostAsyncClick = true,
                clickId = clickId ?? ""
            };
        }

        public static string BuildAdFeedbackBody(
            string brandId,
            string requestId,
            string campaignId,
            string creativeId,
            string reasonCode = "misleading",
            string action = "report",
            string comment = "",
            string siteId = "",
            string zoneId = "",
            string publisherId = "",
            string userKey = "")
        {
            var sb = new StringBuilder("{");
            if (!string.IsNullOrWhiteSpace(brandId))
                sb.Append("\"brand_id\":\"").Append(JsonEscape(brandId.Trim())).Append("\",");
            sb.Append("\"request_id\":\"").Append(JsonEscape(requestId ?? "")).Append("\",");
            sb.Append("\"campaign_id\":\"").Append(JsonEscape(campaignId ?? "")).Append("\",");
            sb.Append("\"creative_id\":\"").Append(JsonEscape(creativeId ?? "")).Append("\",");
            sb.Append("\"site_id\":\"").Append(JsonEscape(siteId ?? "")).Append("\",");
            sb.Append("\"zone_id\":\"").Append(JsonEscape(zoneId ?? "")).Append("\",");
            sb.Append("\"publisher_id\":\"").Append(JsonEscape(publisherId ?? "")).Append("\",");
            sb.Append("\"reason_code\":\"").Append(JsonEscape(string.IsNullOrEmpty(reasonCode) ? "misleading" : reasonCode)).Append("\",");
            sb.Append("\"action\":\"").Append(JsonEscape(string.IsNullOrEmpty(action) ? "report" : action)).Append("\"");
            if (!string.IsNullOrEmpty(comment))
                sb.Append(",\"comment\":\"").Append(JsonEscape(comment)).Append("\"");
            if (!string.IsNullOrEmpty(userKey))
                sb.Append(",\"user_key\":\"").Append(JsonEscape(userKey)).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        public static string BuildCmpReceiptBody(
            string brandId,
            string siteId,
            string consentMode,
            string region = "NONE",
            bool gdprApplies = false,
            string tcfString = "",
            string usPrivacy = "",
            string gppString = "",
            string userKey = "",
            string zoneId = "",
            string cmpVendor = "",
            string receiptId = "")
        {
            var sb = new StringBuilder("{");
            if (!string.IsNullOrWhiteSpace(brandId))
                sb.Append("\"brand_id\":\"").Append(JsonEscape(brandId.Trim())).Append("\",");
            if (!string.IsNullOrEmpty(receiptId))
                sb.Append("\"receipt_id\":\"").Append(JsonEscape(receiptId)).Append("\",");
            sb.Append("\"site_id\":\"").Append(JsonEscape(siteId ?? "")).Append("\",");
            if (!string.IsNullOrEmpty(zoneId))
                sb.Append("\"zone_id\":\"").Append(JsonEscape(zoneId)).Append("\",");
            if (!string.IsNullOrEmpty(userKey))
                sb.Append("\"user_key\":\"").Append(JsonEscape(userKey)).Append("\",");
            if (!string.IsNullOrEmpty(cmpVendor))
                sb.Append("\"cmp_vendor\":\"").Append(JsonEscape(cmpVendor)).Append("\",");
            sb.Append("\"consent_mode\":\"").Append(JsonEscape(string.IsNullOrEmpty(consentMode) ? "unknown" : consentMode)).Append("\",");
            sb.Append("\"region\":\"").Append(JsonEscape(string.IsNullOrEmpty(region) ? "NONE" : region)).Append("\",");
            sb.Append("\"gdpr_applies\":").Append(gdprApplies ? "true" : "false");
            if (!string.IsNullOrEmpty(tcfString))
                sb.Append(",\"tcf_string\":\"").Append(JsonEscape(tcfString)).Append("\"");
            if (!string.IsNullOrEmpty(usPrivacy))
                sb.Append(",\"us_privacy\":\"").Append(JsonEscape(usPrivacy)).Append("\"");
            if (!string.IsNullOrEmpty(gppString))
                sb.Append(",\"gpp_string\":\"").Append(JsonEscape(gppString)).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        public static string BuildReleaseBody(TrackerProof proof, string reason = "no_render")
        {
            var sb = new StringBuilder("{");
            sb.Append("\"request_id\":\"").Append(JsonEscape(proof?.rid ?? "")).Append("\",");
            sb.Append("\"exp\":\"").Append(JsonEscape(proof?.exp ?? "")).Append("\",");
            sb.Append("\"sig\":\"").Append(JsonEscape(proof?.sig ?? "")).Append("\",");
            sb.Append("\"reason\":\"").Append(JsonEscape(string.IsNullOrEmpty(reason) ? "no_render" : reason)).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        public static string BuildVastUrl(string endpoint, string siteId, string zoneId, string placement = "rewarded", string brandId = "")
        {
            var url = endpoint.TrimEnd('/') + PathVast +
                   "?site=" + Uri.EscapeDataString(siteId ?? "") +
                   "&zone=" + Uri.EscapeDataString(zoneId ?? "") +
                   "&placement=" + Uri.EscapeDataString(placement ?? "rewarded");
            if (!string.IsNullOrWhiteSpace(brandId))
                url += "&brand_id=" + Uri.EscapeDataString(brandId.Trim());
            return url;
        }

        public static string BuildVmapUrl(string endpoint, string siteId, string zoneId)
        {
            return endpoint.TrimEnd('/') + PathVmap +
                   "?site=" + Uri.EscapeDataString(siteId ?? "") +
                   "&zone=" + Uri.EscapeDataString(zoneId ?? "");
        }

        public static int ComputeRectVisibilityBps(float minX, float minY, float maxX, float maxY, float screenWidth, float screenHeight)
        {
            float w = maxX - minX;
            float h = maxY - minY;
            if (w <= 0f || h <= 0f || screenWidth <= 0f || screenHeight <= 0f) return 0;
            float ix0 = Math.Max(0f, minX);
            float iy0 = Math.Max(0f, minY);
            float ix1 = Math.Min(screenWidth, maxX);
            float iy1 = Math.Min(screenHeight, maxY);
            if (ix1 <= ix0 || iy1 <= iy0) return 0;
            float visibleArea = (ix1 - ix0) * (iy1 - iy0);
            float totalArea = w * h;
            int bps = (int)Math.Round((visibleArea / totalArea) * 10000.0);
            return Math.Max(0, Math.Min(10000, bps));
        }

        public static string ResolveSafeLanding(string deepLinkUrl, string landingUrl)
        {
            var candidate = !string.IsNullOrWhiteSpace(deepLinkUrl) ? deepLinkUrl.Trim() : (landingUrl ?? "").Trim();
            var low = candidate.ToLowerInvariant();
            if (low.StartsWith("javascript:") || low.StartsWith("data:") || low.StartsWith("vbscript:") || low.StartsWith("//"))
            {
                if (!string.IsNullOrWhiteSpace(landingUrl) &&
                    (landingUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                     landingUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase)))
                    return landingUrl.Trim();
                return null;
            }
            return string.IsNullOrWhiteSpace(candidate) ? null : candidate;
        }

        public static string BuildAttestationChallengeBody(string platform, string publisherId, string appId, string keyId = "")
        {
            var sb = new StringBuilder("{");
            sb.Append("\"platform\":\"").Append(JsonEscape(platform ?? "unity")).Append("\",");
            sb.Append("\"publisher_id\":\"").Append(JsonEscape(publisherId)).Append("\",");
            sb.Append("\"app_id\":\"").Append(JsonEscape(appId)).Append("\"");
            if (!string.IsNullOrEmpty(keyId))
                sb.Append(",\"key_id\":\"").Append(JsonEscape(keyId)).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        public static string BuildAttestationVerifyBody(string platform, string publisherId, string appId, string nonceId, string token, long counter = 1, string keyId = "")
        {
            var sb = new StringBuilder("{");
            sb.Append("\"platform\":\"").Append(JsonEscape(platform ?? "unity")).Append("\",");
            sb.Append("\"publisher_id\":\"").Append(JsonEscape(publisherId)).Append("\",");
            sb.Append("\"app_id\":\"").Append(JsonEscape(appId)).Append("\",");
            sb.Append("\"nonce_id\":\"").Append(JsonEscape(nonceId)).Append("\",");
            sb.Append("\"token\":\"").Append(JsonEscape(token)).Append("\",");
            sb.Append("\"counter\":").Append(counter.ToString(CultureInfo.InvariantCulture));
            if (!string.IsNullOrEmpty(keyId))
                sb.Append(",\"key_id\":\"").Append(JsonEscape(keyId)).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }

        public static string JsonEscape(string s)
        {
            if (s == null) return "";
            var sb = new StringBuilder(s.Length + 8);
            foreach (var ch in s)
            {
                switch (ch)
                {
                    case '"': sb.Append("\\\""); break;
                    case '\\': sb.Append("\\\\"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (ch < ' ') sb.Append("\\u").Append(((int)ch).ToString("x4"));
                        else sb.Append(ch);
                        break;
                }
            }
            return sb.ToString();
        }
    }

    public sealed class ConsentData
    {
        public string region;
        public string tcf;
        public string gpp;
        public string gppSid;
        public string ccpa;
        public bool gpc;
        public string consentModeV2Json;
        public bool? piplConsent;
        public bool? piplCrossBorderConsent;
        public bool coppaChildDirected;
        public int visitorAge;
        public string[] purposeConsents;
        public bool withdrawn;
        public bool denied;
    }

    [Serializable]
    public sealed class ComplianceDecision
    {
        public string[] matched_packs;
        public string[] matched_pack_versions;
        public string[] party_countries;
        public string privacy_mode;
        public bool ad_label_required;
        public string ad_label_text;
        public bool one_click_close_required;
        public bool why_this_ad_required;
        public string why_this_ad_url;
        public bool ai_generated;
        public string ai_disclosure_text;
        public string algorithm_filing_id;
        public bool do_not_sell_link;
        public string data_residency_region;
        public bool cross_border_consent_required;
    }

    public sealed class TrackerProof
    {
        public string rid = "";
        public string exp = "";
        public string sig = "";
    }

    public sealed class DualTrackClickResolution
    {
        public string mode = "direct_async";
        public string url = "";
        public bool shouldPostAsyncClick = true;
        public string clickId = "";
    }
}
