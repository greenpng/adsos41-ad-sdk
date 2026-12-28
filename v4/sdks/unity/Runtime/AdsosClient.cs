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

    /// <summary>
    /// AdsOS 4.0 Unity runtime client wrapping AdsosCore over UnityWebRequest.
    /// Targets /v1/ad/request, /v1/events/batch, /v1/vast, /v1/vast/event,
    /// /v1/reservations/release, /v1/public/ad-feedback, and /v1/public/cmp/receipt.
    /// </summary>
    public sealed class AdsosClient : MonoBehaviour
    {
        public string endpoint = "";
        public string brandId = "";
        public int timeoutSeconds = 8;

        private bool _isForeground = true;
        private readonly HashSet<string> claimedRewardRequests = new HashSet<string>();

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
            var baseUrl = (endpoint ?? "").TrimEnd('/');
            var requestId = AdsosCore.NewRequestId("unity");
            var attestationKind = AdsosCore.MapPlatformToAttestationKind(attestationPlatform);
            var effectiveBrand = string.IsNullOrWhiteSpace(brandId) ? "" : brandId.Trim();
            var body = AdsosCore.BuildRequestBody(
                requestId, siteId, zoneId, publisherId,
                "mobile", Application.systemLanguage.ToString(),
                Screen.width, Screen.height, geoCountry, consent, keywords, userKey,
                effectiveBrand, attestationKind, attestationToken);

            using (var req = new UnityWebRequest(baseUrl + AdsosCore.PathAdRequest, UnityWebRequest.kHttpVerbPOST))
            {
                req.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                req.SetRequestHeader("Cache-Control", "no-store");
                if (!string.IsNullOrEmpty(effectiveBrand))
                {
                    req.SetRequestHeader("X-AdsOS-Brand-ID", effectiveBrand);
                }
                req.timeout = timeoutSeconds > 0 ? timeoutSeconds : 8;

                yield return req.SendWebRequest();

                if (req.responseCode == 204)
                {
                    onNoFill?.Invoke();
                    yield break;
                }
                if (req.result != UnityWebRequest.Result.Success || req.responseCode != 200)
                {
                    onError?.Invoke(string.IsNullOrEmpty(req.error) ? ("HTTP " + req.responseCode) : req.error);
                    yield break;
                }
                var rawJson = req.downloadHandler.text;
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
                if (onAnchor != null && req.result == UnityWebRequest.Result.Success && !string.IsNullOrEmpty(req.downloadHandler.text))
                {
                    var parsed = JsonUtility.FromJson<AdsosBatchResponse>(req.downloadHandler.text);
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
        }

        private IEnumerator PostJson(string path, string jsonBody)
        {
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
