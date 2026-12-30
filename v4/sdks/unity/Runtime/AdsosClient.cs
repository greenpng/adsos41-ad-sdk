using System;
using System.Collections;
using System.Collections.Generic;
using System.Text;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.Networking;

namespace Adsos.Sdk
{
    [Serializable]
    public sealed class AdsosTrackers
    {
        public string impression;
        public string viewability;
        public string click;
        public string progress;
    }

    [Serializable]
    public sealed class AdsosDecision
    {
        public string requestId;
        public string auctionId;
        public string campaignId;
        public string creativeId;
        public string billingModel;
        public string format;
        public string kind;
        public int width;
        public int height;
        public string html;
        public string imageUrl;
        public string videoUrl;
        public string landingUrl;
        public string deepLinkUrl;
        public string clickId;
        public string resolvedLandingUrl;
        public string resolvedDeepLinkUrl;
        public string clickRedirectUrl;
        public string clickNavigationMode;
        public string viewAnchorToken;
        public bool passback;
        public string passbackHtml;
        public string reason;
        public string title;
        public string body;
        public string cta;
        public string sponsor;
        public string iconUrl;
        public AdsosTrackers trackers;
        public ComplianceDecision compliance;
        public AdsosStyleDescriptor style;
        public AdsosZoneControls zoneControls;
        public AdsosRewardPolicy rewardPolicy;
        public string promoCode;
        public AdsosProductItem[] products;
        public int hideAfterClickSec;
        [NonSerialized]
        public string rawStyleJson;
        [NonSerialized]
        public string rawZoneControlsJson;
        [NonSerialized]
        public string rawRewardPolicyJson;
    }

    [Serializable]
    internal sealed class AdsosBatchResultItem
    {
        public bool ok = true;
        public bool replay;
        public bool reward_claimed;
        public string reward_status;
        public string reward_id;
        public string[] reasons;
        public string view_anchor_sig;
        public string first_viewable_at;
    }

    [Serializable]
    internal sealed class AdsosBatchResponse
    {
        public bool ok = true;
        public bool reward_claimed;
        public string reward_status;
        public string reward_id;
        public string view_anchor_sig;
        public string first_viewable_at;
        public AdsosBatchResultItem[] results;
    }

    [Serializable]
    internal sealed class AdsosAttestationChallengeResponse
    {
        public string nonce_id;
    }

    [Serializable]
    internal sealed class AdsosDecisionWrapper
    {
        public bool ok;
        public bool fill = true;
        public bool passback;
        public string passback_html;
        public string reason;
        public AdsosDecision decision;
    }

    [Serializable]
    internal sealed class AdsosSdkConfigAppCryptoKeyJson
    {
        public string kid;
        public string alg;
        public string pub;
        public string expires_at;
    }

    [Serializable]
    internal sealed class AdsosSdkConfigAppCryptoJson
    {
        public int version;
        public string active_kid;
        public AdsosSdkConfigAppCryptoKeyJson[] keys;
        public string manifest_sig_alg;
        public string manifest_sig_kid;
        public string manifest_sig;
        public string[] spki_pins_sha256;
        public string mode;
    }

    [Serializable]
    internal sealed class AdsosSdkConfigResponseJson
    {
        public bool ok;
        public AdsosSdkConfigAppCryptoJson app_crypto;
    }

    [Serializable]
    internal sealed class AdsosEncResponseEnvelopeJson
    {
        public int v;
        public string kid;
        public string nonce;
        public string ct;
    }

    [Serializable]
    internal sealed class AdsosErrorResponseJson
    {
        public string error;
    }

    /// <summary>
    /// AdsOS 4.0 Unity runtime client wrapping AdsosCore over UnityWebRequest.
    /// Targets /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
    /// /v1/reservations/release, /v1/public/ad-feedback, and /v1/public/cmp/receipt.
    /// </summary>
    public sealed class AdsosClient : MonoBehaviour
    {
        public string endpoint = "";
        public string brandId = "";
        public string appId = "";
        public string sdkVersion = "unity/4.2.0";
        public string pinnedManifestRootPubB64u = "";
        public int timeoutSeconds = 8;

        private bool _isForeground = true;
        private readonly HashSet<string> claimedRewardRequests = new HashSet<string>();
        private AdsosCryptoEnvelope.AppCryptoConfig _appCryptoConfig;
        private long _clockOffsetMs;

        public bool SetAppCryptoConfig(AdsosCryptoEnvelope.AppCryptoConfig config, bool verifyManifest = true)
        {
            if (config == null)
            {
                _appCryptoConfig = null;
                return true;
            }
            if (verifyManifest && !string.IsNullOrWhiteSpace(pinnedManifestRootPubB64u))
            {
                byte[] rootPub;
                try { rootPub = AdsosCryptoEnvelope.Base64UrlDecode(pinnedManifestRootPubB64u); }
                catch { return false; }
                if (!AdsosCryptoEnvelope.VerifyKeyManifest(config, rootPub)) return false;
            }
            _appCryptoConfig = config;
            return true;
        }

        public AdsosCryptoEnvelope.AppCryptoConfig GetAppCryptoConfig() => _appCryptoConfig;

        public IEnumerator FetchSdkConfig(string siteId = "", string zoneId = "", Action<bool> onDone = null)
        {
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            var effectiveBrand = string.IsNullOrWhiteSpace(brandId) ? "" : brandId.Trim();
            var url = baseUrl + AdsosCore.PathSdkConfig + "?platform=unity";
            if (!string.IsNullOrEmpty(effectiveBrand)) url += "&brand_id=" + Uri.EscapeDataString(effectiveBrand);
            if (!string.IsNullOrEmpty(siteId)) url += "&site_id=" + Uri.EscapeDataString(siteId);
            if (!string.IsNullOrEmpty(zoneId)) url += "&zone_id=" + Uri.EscapeDataString(zoneId);
            using (var req = UnityWebRequest.Get(url))
            {
                req.SetRequestHeader("Accept", "application/json");
                if (!string.IsNullOrEmpty(effectiveBrand))
                    req.SetRequestHeader("X-AdsOS-Brand-ID", effectiveBrand);
                req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;
                yield return req.SendWebRequest();
                if (req.result != UnityWebRequest.Result.Success || req.responseCode < 200 || req.responseCode >= 300)
                {
                    onDone?.Invoke(false);
                    yield break;
                }
                var parsed = JsonUtility.FromJson<AdsosSdkConfigResponseJson>(req.downloadHandler.text);
                if (parsed != null && parsed.app_crypto != null && !string.IsNullOrEmpty(parsed.app_crypto.active_kid))
                {
                    var cfg = new AdsosCryptoEnvelope.AppCryptoConfig
                    {
                        version = parsed.app_crypto.version > 0 ? parsed.app_crypto.version : 1,
                        active_kid = parsed.app_crypto.active_kid ?? "",
                        manifest_sig_alg = parsed.app_crypto.manifest_sig_alg ?? "",
                        manifest_sig_kid = parsed.app_crypto.manifest_sig_kid ?? "",
                        manifest_sig = parsed.app_crypto.manifest_sig ?? "",
                        mode = parsed.app_crypto.mode ?? "off",
                        keys = new List<AdsosCryptoEnvelope.AppCryptoKey>(),
                        spki_pins_sha256 = new List<string>()
                    };
                    if (parsed.app_crypto.keys != null)
                    {
                        foreach (var k in parsed.app_crypto.keys)
                        {
                            if (k != null && !string.IsNullOrEmpty(k.kid) && !string.IsNullOrEmpty(k.pub))
                            {
                                cfg.keys.Add(new AdsosCryptoEnvelope.AppCryptoKey
                                {
                                    kid = k.kid,
                                    alg = k.alg ?? "",
                                    pub = k.pub,
                                    expires_at = k.expires_at ?? ""
                                });
                            }
                        }
                    }
                    if (parsed.app_crypto.spki_pins_sha256 != null)
                        cfg.spki_pins_sha256.AddRange(parsed.app_crypto.spki_pins_sha256);
                    bool ok = SetAppCryptoConfig(cfg, verifyManifest: true);
                    onDone?.Invoke(ok);
                    yield break;
                }
                _appCryptoConfig = null;
                onDone?.Invoke(true);
            }
        }

        private sealed class ProtectedHttpResult
        {
            public long responseCode;
            public bool isSuccess;
            public string error;
            public string text;
        }

        private IEnumerator SendProtectedPost(
            string path,
            string plaintextJson,
            string zoneId,
            Action<ProtectedHttpResult> onComplete,
            bool allowRetry = true)
        {
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            var effectiveBrand = string.IsNullOrWhiteSpace(brandId) ? "" : brandId.Trim();
            var effectiveAppId = !string.IsNullOrWhiteSpace(appId) ? appId.Trim() : Application.identifier;
            var activeKey = (_appCryptoConfig != null && _appCryptoConfig.IsEnabled()) ? _appCryptoConfig.ActiveKey() : null;

            AdsosCryptoEnvelope.SealedRequest sealedReq = null;
            string wireBody = plaintextJson;
            string contentType = "application/json";
            if (activeKey != null)
            {
                long tsMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() + _clockOffsetMs;
                sealedReq = AdsosCryptoEnvelope.SealRequest(
                    plaintextJson,
                    activeKey.pub,
                    activeKey.kid,
                    effectiveBrand,
                    effectiveAppId ?? "",
                    zoneId ?? "",
                    sdkVersion ?? "unity/4.2.0",
                    "POST",
                    path,
                    tsMs);
                wireBody = sealedReq.EnvelopeJson;
                contentType = AdsosCryptoEnvelope.MediaType;
            }

            long code = 0;
            bool ok = false;
            string err = "";
            string respText = "";
            string respCt = "";
            string serverTimeHdr = "";
            try
            {
                using (var req = new UnityWebRequest(baseUrl + path, UnityWebRequest.kHttpVerbPOST))
                {
                    req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(wireBody));
                    req.downloadHandler = new DownloadHandlerBuffer();
                    req.SetRequestHeader("Content-Type", contentType);
                    req.SetRequestHeader("Cache-Control", "no-store");
                    if (sealedReq != null)
                        req.SetRequestHeader("Accept", AdsosCryptoEnvelope.MediaType);
                    if (!string.IsNullOrEmpty(effectiveBrand))
                        req.SetRequestHeader("X-AdsOS-Brand-ID", effectiveBrand);
                    req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;
                    yield return req.SendWebRequest();
                    code = req.responseCode;
                    ok = req.result == UnityWebRequest.Result.Success;
                    err = req.error ?? "";
                    respText = req.downloadHandler != null ? (req.downloadHandler.text ?? "") : "";
                    respCt = req.GetResponseHeader("Content-Type") ?? "";
                    serverTimeHdr = req.GetResponseHeader(AdsosCryptoEnvelope.HeaderServerTimeMs) ?? "";
                }

                if (sealedReq != null && allowRetry && code == 401 && !string.IsNullOrEmpty(serverTimeHdr))
                {
                    var errObj = JsonUtility.FromJson<AdsosErrorResponseJson>(respText);
                    if (errObj != null && errObj.error == "app_crypto_clock_skew" && long.TryParse(serverTimeHdr.Trim(), out long srvMs))
                    {
                        _clockOffsetMs = srvMs - DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                        sealedReq.Session.Zeroize();
                        yield return SendProtectedPost(path, plaintextJson, zoneId, onComplete, allowRetry: false);
                        yield break;
                    }
                }
                if (sealedReq != null && allowRetry && code == 409)
                {
                    var errObj = JsonUtility.FromJson<AdsosErrorResponseJson>(respText);
                    if (errObj != null && errObj.error == "app_crypto_key_expired")
                    {
                        sealedReq.Session.Zeroize();
                        yield return FetchSdkConfig("", zoneId, null);
                        yield return SendProtectedPost(path, plaintextJson, zoneId, onComplete, allowRetry: false);
                        yield break;
                    }
                }

                if (sealedReq != null && !string.IsNullOrEmpty(respText) && respCt.IndexOf(AdsosCryptoEnvelope.MediaType, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    var env = JsonUtility.FromJson<AdsosEncResponseEnvelopeJson>(respText);
                    if (env != null && !string.IsNullOrEmpty(env.ct))
                    {
                        respText = AdsosCryptoEnvelope.OpenResponse(env.kid ?? "", env.nonce ?? "", env.ct, sealedReq.Session, (int)code);
                    }
                }
            }
            finally
            {
                sealedReq?.Session?.Zeroize();
            }

            onComplete?.Invoke(new ProtectedHttpResult
            {
                responseCode = code,
                isSuccess = ok,
                error = err,
                text = respText
            });
        }

        private void OnApplicationPause(bool pauseStatus)
        {
            _isForeground = !pauseStatus;
        }

        public IEnumerator RequestAd(
            string siteId,
            string zoneId,
            string publisherId,
            ConsentData consent,
            Action<AdsosDecision> onFilled,
            Action onNoFill,
            Action<string> onError,
            string geoCountry = "",
            string[] keywords = null,
            string userKey = "",
            string attestationToken = null,
            string attestationPlatform = "")
        {
            var requestId = AdsosCore.NewRequestId("unity");
            var attestationKind = AdsosCore.MapPlatformToAttestationKind(attestationPlatform);
            var effectiveBrand = string.IsNullOrWhiteSpace(brandId) ? "" : brandId.Trim();
            var effectiveAppId = !string.IsNullOrWhiteSpace(appId) ? appId.Trim() : Application.identifier;
            var mobileSignalsJson = AdsosDeviceIntegrity.CollectMobileSignalsJson(effectiveAppId ?? "");
            var body = AdsosCore.BuildRequestBody(
                requestId, siteId, zoneId, publisherId,
                "mobile", Application.systemLanguage.ToString(),
                Screen.width, Screen.height, geoCountry, consent, keywords, userKey,
                effectiveBrand, attestationKind, attestationToken, mobileSignalsJson, effectiveAppId);

            ProtectedHttpResult httpRes = null;
            yield return SendProtectedPost(AdsosCore.PathAdRequest, body, zoneId, r => httpRes = r);
            if (httpRes == null)
            {
                onError?.Invoke("transport_error");
                yield break;
            }
            if (httpRes.responseCode == 204)
            {
                onNoFill?.Invoke();
                yield break;
            }
            if (!httpRes.isSuccess || httpRes.responseCode != 200)
            {
                onError?.Invoke(string.IsNullOrEmpty(httpRes.error) ? ("HTTP " + httpRes.responseCode) : httpRes.error);
                yield break;
            }
            var rawJson = httpRes.text;
            var wrapper = JsonUtility.FromJson<AdsosDecisionWrapper>(rawJson);
            if (wrapper == null)
            {
                onError?.Invoke("malformed_decision");
                yield break;
            }
            var isPassback = wrapper.passback ||
                             (wrapper.decision != null && (wrapper.decision.passback || !string.IsNullOrEmpty(wrapper.decision.passbackHtml))) ||
                             (!wrapper.fill && !string.IsNullOrEmpty(wrapper.passback_html));
            if (isPassback)
            {
                var pbHtml = !string.IsNullOrEmpty(wrapper.passback_html)
                    ? wrapper.passback_html
                    : (wrapper.decision?.passbackHtml ?? "");
                var pbDecision = wrapper.decision ?? new AdsosDecision();
                pbDecision.passback = true;
                pbDecision.passbackHtml = AdsosCore.SanitizePassbackHtml(pbHtml);
                if (string.IsNullOrEmpty(pbDecision.reason)) pbDecision.reason = wrapper.reason;
                onFilled?.Invoke(pbDecision);
                yield break;
            }
            if (wrapper.decision == null || wrapper.decision.trackers == null)
            {
                onError?.Invoke("malformed_decision");
                yield break;
            }
            wrapper.decision.rawStyleJson = AdsosStyleTokens.ExtractStyleJsonFromPayload(rawJson);
            wrapper.decision.rawZoneControlsJson = AdsosStyleTokens.ExtractZoneControlsJsonFromPayload(rawJson);
            wrapper.decision.rawRewardPolicyJson = AdsosStyleTokens.ExtractRewardPolicyJsonFromPayload(rawJson);
            onFilled?.Invoke(wrapper.decision);
        }

        public IEnumerator TrackImpression(AdsosDecision decision, bool rendered = true, Action<string, string> onAnchor = null)
        {
            if (decision == null || decision.passback || decision.trackers == null) yield break;
            var proof = AdsosCore.ParseProof(decision.trackers.impression);
            var body = AdsosCore.BuildImpressionBatchBody(proof, rendered);
            yield return PostBatchJson(AdsosCore.PathEventsBatch, body, onAnchor);
        }

        public IEnumerator TrackViewability(
            AdsosDecision decision,
            int visibleRatioBps,
            long continuousVisibleMs,
            string viewAnchorSig = "",
            string firstViewableAt = "",
            Action<string, string> onAnchor = null)
        {
            if (decision == null || decision.passback || decision.trackers == null) yield break;
            var proof = AdsosCore.ParseProof(decision.trackers.viewability);
            var anchor = !string.IsNullOrEmpty(viewAnchorSig) ? viewAnchorSig : (decision.viewAnchorToken ?? "");
            var body = AdsosCore.BuildViewabilityBatchBody(proof, visibleRatioBps, continuousVisibleMs, _isForeground, anchor, firstViewableAt);
            yield return PostBatchJson(AdsosCore.PathEventsBatch, body, onAnchor);
        }

        public IEnumerator TrackClick(AdsosDecision decision, long timeToClickMs = 0, int visibleRatioBps = 10000)
        {
            if (decision == null || decision.passback || decision.trackers == null) yield break;
            var proof = AdsosCore.ParseProof(decision.trackers.click);
            var body = AdsosCore.BuildClickBatchBody(proof, timeToClickMs, visibleRatioBps, _isForeground, decision.clickId ?? "");
            yield return PostJson(AdsosCore.PathEventsBatch, body);
        }

        public IEnumerator TrackRewardComplete(AdsosDecision decision, Action<bool, string> onResult = null, int completionPctBps = 10000)
        {
            if (decision == null || decision.passback || decision.trackers == null)
            {
                onResult?.Invoke(false, "invalid_decision");
                yield break;
            }
            var trackerUrl = !string.IsNullOrEmpty(decision.trackers.viewability)
                ? decision.trackers.viewability
                : decision.trackers.impression;
            var proof = AdsosCore.ParseProof(trackerUrl);
            var reqKey = !string.IsNullOrWhiteSpace(decision.requestId) ? decision.requestId.Trim() : (proof.rid ?? "").Trim();
            if (!string.IsNullOrEmpty(reqKey) && claimedRewardRequests.Contains(reqKey))
            {
                onResult?.Invoke(false, "replay");
                yield break;
            }
            var evType = !string.IsNullOrEmpty(decision.videoUrl) ? "vast_complete" : "reward_complete";
            var body = "{\"events\":[{\"request_id\":\"" + AdsosCore.JsonEscape(proof.rid) +
                       "\",\"event_type\":\"" + evType + "\",\"exp\":\"" + AdsosCore.JsonEscape(proof.exp) +
                       "\",\"sig\":\"" + AdsosCore.JsonEscape(proof.sig) +
                       "\",\"publisher_type\":\"in_game\",\"completion_pct_bps\":" + completionPctBps +
                       ",\"visible_ratio_bps\":10000,\"page_visible\":" + (_isForeground ? "true" : "false") + "}]}";
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            using (var req = new UnityWebRequest(baseUrl + AdsosCore.PathEventsBatch, UnityWebRequest.kHttpVerbPOST))
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                if (!string.IsNullOrWhiteSpace(brandId))
                {
                    req.SetRequestHeader("X-AdsOS-Brand-ID", brandId.Trim());
                }
                req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;
                yield return req.SendWebRequest();
                bool httpOk = req.responseCode >= 200 && req.responseCode < 300;
                var respText = req.downloadHandler?.text ?? "";
                AdsosBatchResponse parsed = null;
                if (httpOk && !string.IsNullOrWhiteSpace(respText))
                {
                    try { parsed = JsonUtility.FromJson<AdsosBatchResponse>(respText); } catch { parsed = null; }
                }
                AdsosBatchResultItem first = (parsed != null && parsed.results != null && parsed.results.Length > 0) ? parsed.results[0] : null;
                string rewardStatus = ((first != null && !string.IsNullOrEmpty(first.reward_status)) ? first.reward_status : (parsed?.reward_status ?? "")).Trim().ToLowerInvariant();
                bool explicitClaim = (first != null && first.reward_claimed) || (parsed != null && parsed.reward_claimed);
                bool bodyFail = parsed == null || !parsed.ok || (first != null && !first.ok);
                bool isRewardReplay = rewardStatus == "replay";
                bool rejected = !httpOk || bodyFail || rewardStatus == "rejected" || rewardStatus == "denied" || rewardStatus == "invalid" || rewardStatus == "failed";
                bool freshRewardClaim = explicitClaim || rewardStatus == "claimed";
                bool claimed = !rejected && !isRewardReplay && freshRewardClaim;
                if (claimed && !string.IsNullOrEmpty(reqKey))
                {
                    claimedRewardRequests.Add(reqKey);
                }
                string statusOut = !string.IsNullOrEmpty(rewardStatus) ? rewardStatus : (claimed ? "claimed" : ("http_" + req.responseCode));
                onResult?.Invoke(claimed, statusOut);
            }
        }

        public IEnumerator ReportAdFeedback(
            AdsosDecision decision,
            string reasonCode = "misleading",
            string action = "report",
            string comment = "",
            string siteId = "",
            string zoneId = "",
            string publisherId = "",
            string userKey = "")
        {
            var body = AdsosCore.BuildAdFeedbackBody(
                brandId,
                decision?.requestId ?? "",
                decision?.campaignId ?? "",
                decision?.creativeId ?? "",
                reasonCode,
                action,
                comment,
                siteId,
                zoneId,
                publisherId,
                userKey);
            yield return PostJson(AdsosCore.PathAdFeedback, body);
        }

        public IEnumerator SubmitCmpReceipt(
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
            var body = AdsosCore.BuildCmpReceiptBody(
                brandId, siteId, consentMode, region, gdprApplies,
                tcfString, usPrivacy, gppString, userKey, zoneId, cmpVendor, receiptId);
            yield return PostJson(AdsosCore.PathCmpReceipt, body);
        }

        public IEnumerator ReleaseOnNoRender(AdsosDecision decision, string reason = "no_render")
        {
            if (decision == null || decision.passback || decision.trackers == null) yield break;
            var proof = AdsosCore.ParseProof(decision.trackers.impression);
            var body = AdsosCore.BuildReleaseBody(proof, reason);
            yield return PostJson(AdsosCore.PathReservationRelease, body);
        }

        public IEnumerator SendGameHeartbeat(AdsosDecision decision, int visibleRatioBps = 10000, long continuousVisibleMs = 1000)
        {
            if (decision == null || decision.passback || decision.trackers == null) yield break;
            var proof = AdsosCore.ParseProof(decision.trackers.viewability);
            var body = "{\"events\":[{\"request_id\":\"" + AdsosCore.JsonEscape(proof.rid) +
                       "\",\"event_type\":\"viewability\",\"exp\":\"" + AdsosCore.JsonEscape(proof.exp) +
                       "\",\"sig\":\"" + AdsosCore.JsonEscape(proof.sig) +
                       "\",\"publisher_type\":\"in_game\",\"visible_ratio_bps\":" + visibleRatioBps +
                       ",\"continuous_visible_ms\":" + continuousVisibleMs +
                       ",\"page_visible\":" + (_isForeground ? "true" : "false") + "}]}";
            yield return PostJson(AdsosCore.PathEventsBatch, body);
        }

        public IEnumerator RequestAttestationChallenge(string platform, string publisherId, string appId, Action<string> onNonce, string keyId = "")
        {
            var body = AdsosCore.BuildAttestationChallengeBody(platform, publisherId, appId, keyId);
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            using (var req = new UnityWebRequest(baseUrl + AdsosCore.PathAttestationChallenge, UnityWebRequest.kHttpVerbPOST))
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                if (!string.IsNullOrWhiteSpace(brandId))
                {
                    req.SetRequestHeader("X-AdsOS-Brand-ID", brandId.Trim());
                }
                req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;
                yield return req.SendWebRequest();
                var parsed = req.result == UnityWebRequest.Result.Success
                    ? JsonUtility.FromJson<AdsosAttestationChallengeResponse>(req.downloadHandler.text)
                    : null;
                onNonce?.Invoke(parsed?.nonce_id ?? "");
            }
        }

        public IEnumerator VerifyAttestation(string platform, string publisherId, string appId, string nonceId, string token, long counter = 1, string keyId = "")
        {
            var body = AdsosCore.BuildAttestationVerifyBody(platform, publisherId, appId, nonceId, token, counter, keyId);
            yield return PostJson(AdsosCore.PathAttestationVerify, body);
        }

        public string BuildRewardedVastUrl(string siteId, string zoneId)
        {
            return AdsosCore.BuildVastUrl(endpoint, siteId, zoneId, "rewarded", brandId);
        }

        public DualTrackClickResolution ResolveDualTrackClick(AdsosDecision decision)
        {
            if (decision == null) return null;
            return AdsosCore.ResolveDualTrackClick(
                decision.clickNavigationMode,
                decision.clickRedirectUrl,
                decision.resolvedDeepLinkUrl,
                decision.deepLinkUrl,
                decision.resolvedLandingUrl,
                decision.landingUrl,
                decision.clickId);
        }

        public void OpenSafeLanding(AdsosDecision decision)
        {
            if (decision == null) return;
            var plan = ResolveDualTrackClick(decision);
            var target = plan != null ? plan.url : AdsosCore.ResolveSafeLanding(decision.deepLinkUrl, decision.landingUrl);
            if (!string.IsNullOrEmpty(target))
            {
                Application.OpenURL(target);
            }
        }

        private IEnumerator PostBatchJson(string path, string jsonBody, Action<string, string> onAnchor)
        {
            ProtectedHttpResult httpRes = null;
            yield return SendProtectedPost(path, jsonBody, "", r => httpRes = r);
            if (onAnchor != null && httpRes != null && httpRes.isSuccess && !string.IsNullOrEmpty(httpRes.text))
            {
                var parsed = JsonUtility.FromJson<AdsosBatchResponse>(httpRes.text);
                if (parsed != null)
                {
                    var sig = (parsed.results != null && parsed.results.Length > 0 && !string.IsNullOrEmpty(parsed.results[0].view_anchor_sig))
                        ? parsed.results[0].view_anchor_sig
                        : (parsed.view_anchor_sig ?? "");
                    var firstAt = (parsed.results != null && parsed.results.Length > 0 && !string.IsNullOrEmpty(parsed.results[0].first_viewable_at))
                        ? parsed.results[0].first_viewable_at
                        : (parsed.first_viewable_at ?? "");
                    if (!string.IsNullOrEmpty(sig)) onAnchor(sig, firstAt);
                }
            }
        }

        private IEnumerator PostJson(string path, string jsonBody)
        {
            if (path == AdsosCore.PathEventsBatch ||
                path == AdsosCore.PathReservationRelease ||
                path == AdsosCore.PathAttestationChallenge ||
                path == AdsosCore.PathAttestationVerify)
            {
                yield return SendProtectedPost(path, jsonBody, "", null);
                yield break;
            }
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            using (var req = new UnityWebRequest(baseUrl + path, UnityWebRequest.kHttpVerbPOST))
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(jsonBody));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                if (!string.IsNullOrWhiteSpace(brandId))
                {
                    req.SetRequestHeader("X-AdsOS-Brand-ID", brandId.Trim());
                }
                req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;
                yield return req.SendWebRequest();
            }
        }
    }
}
