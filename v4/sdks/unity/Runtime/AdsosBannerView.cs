using System;
using System.Collections;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.UI;

namespace Adsos.Sdk
{
    /// <summary>
    /// AdsOS 4.0 Unity lifecycle-aware banner view.
    /// Gates impression beacons strictly on real Texture2D load (releasing unrendered holds on failure),
    /// renders sanitized passback HTML fallback with zero billing beacons when passback == true,
    /// measures real RectTransform viewport intersection across foreground frames, tracks real
    /// clicks + safe landing URLs, and exposes Ad / Why this ad / Do Not Sell / Report-Mute / Close UI.
    /// </summary>
    public sealed class AdsosBannerView : MonoBehaviour
    {
        public AdsosClient client;
        public RawImage targetImage;
        public Text passbackText;
        public Text adLabelText;
        public Text aiDisclosureText;
        public Text whyThisAdText;
        public Text doNotSellText;
        public Text reportText;
        public Button adClickButton;
        public Button whyThisAdButton;
        public Button doNotSellButton;
        public Button reportButton;
        public Button closeButton;
        public string locale = "en";
        public bool requireViewportPixelForImpression = false;

        public event Action<AdsosDecision> OnDoNotSell;
        public event Action<AdsosDecision, string, string> OnReportFeedback;
        public event Action<string> OnPassback;
        public event Action OnClosed;

        private AdsosDecision _activeDecision;
        private Texture2D _loadedTexture;
        private bool _rendered;
        private bool _passbackActive;
        private bool _foreground = true;
        private bool _focused = true;
        private string _viewAnchorSig = "";
        private string _firstViewableAt = "";
        private float _renderedAtRealtime;
        private string _lastSiteId = "";
        private string _lastZoneId = "";
        private string _lastPublisherId = "";
        private Coroutine _loadRoutine;
        private Coroutine _viewRoutine;

        private void Awake()
        {
            if (adClickButton != null)
            {
                adClickButton.onClick.AddListener(OnAdClicked);
            }
            if (closeButton != null)
            {
                closeButton.onClick.AddListener(OnCloseClicked);
            }
            if (whyThisAdButton != null)
            {
                whyThisAdButton.onClick.AddListener(OnWhyThisAdClicked);
            }
            if (doNotSellButton != null)
            {
                doNotSellButton.onClick.AddListener(OnDoNotSellClicked);
            }
            if (reportButton != null)
            {
                reportButton.onClick.AddListener(() => OnReportClicked());
            }
        }

        private void OnApplicationPause(bool pauseStatus)
        {
            _foreground = !pauseStatus;
        }

        private void OnApplicationFocus(bool hasFocus)
        {
            _focused = hasFocus;
        }

        public void LoadBanner(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            if (client == null) return;
            _lastSiteId = siteId ?? "";
            _lastZoneId = zoneId ?? "";
            _lastPublisherId = publisherId ?? "";
            _rendered = false;
            _passbackActive = false;
            StopActiveRoutines();
            _loadRoutine = StartCoroutine(LoadCoroutine(siteId, zoneId, publisherId, consent));
        }

        private IEnumerator LoadCoroutine(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            AdsosDecision filled = null;
            string reqErr = null;
            yield return client.RequestAd(
                siteId, zoneId, publisherId, consent,
                d => filled = d,
                () => filled = null,
                err => reqErr = err
            );
            if (filled == null || reqErr != null)
            {
                _activeDecision = null;
                yield break;
            }
            if (filled.passback || !string.IsNullOrEmpty(filled.passbackHtml))
            {
                _activeDecision = null;
                _passbackActive = true;
                if (passbackText != null)
                {
                    passbackText.gameObject.SetActive(true);
                    passbackText.text = filled.passbackHtml ?? "";
                }
                OnPassback?.Invoke(filled.passbackHtml ?? "");
                yield break;
            }
            if (passbackText != null)
            {
                passbackText.gameObject.SetActive(false);
            }
            _activeDecision = filled;
            ApplyComplianceUI(filled);

            if (!string.IsNullOrEmpty(filled.imageUrl))
            {
                using (var texReq = UnityWebRequestTexture.GetTexture(filled.imageUrl))
                {
                    texReq.timeout = client.timeoutSeconds > 0 ? client.timeoutSeconds : 8;
                    yield return texReq.SendWebRequest();
                    if (texReq.result != UnityWebRequest.Result.Success)
                    {
                        yield return client.ReleaseOnNoRender(filled, "asset_load_error");
                        _activeDecision = null;
                        yield break;
                    }
                    _loadedTexture = DownloadHandlerTexture.GetContent(texReq);
                    if (_loadedTexture == null || _loadedTexture.width <= 0 || _loadedTexture.height <= 0)
                    {
                        yield return client.ReleaseOnNoRender(filled, "asset_empty_texture");
                        _activeDecision = null;
                        yield break;
                    }
                    if (targetImage != null)
                    {
                        targetImage.texture = _loadedTexture;
                    }
                }
            }

            _viewAnchorSig = filled.viewAnchorToken ?? "";
            _firstViewableAt = "";
            var needsPixelGate = requireViewportPixelForImpression ||
                string.Equals(filled.format, "native_feed", StringComparison.OrdinalIgnoreCase);
            if (needsPixelGate)
            {
                var gateWait = new WaitForSeconds(0.1f);
                while (_activeDecision == filled && ComputeCurrentViewportRatioBps() <= 0)
                {
                    yield return gateWait;
                }
                if (_activeDecision != filled) yield break;
            }
            _rendered = true;
            _renderedAtRealtime = Time.realtimeSinceStartup;
            yield return client.TrackImpression(filled, true, (sig, firstAt) =>
            {
                if (!string.IsNullOrEmpty(sig)) { _viewAnchorSig = sig; _firstViewableAt = firstAt; }
            });
            _viewRoutine = StartCoroutine(ObserveViewabilityCoroutine(filled));
        }

        private void ApplyComplianceUI(AdsosDecision decision)
        {
            var comp = decision?.compliance;
            if (adLabelText != null)
            {
                var showLabel = comp == null || comp.ad_label_required || !string.IsNullOrEmpty(comp.ad_label_text);
                adLabelText.gameObject.SetActive(showLabel);
                adLabelText.text = !string.IsNullOrEmpty(comp?.ad_label_text)
                    ? comp.ad_label_text
                    : AdsosCore.LocalizedComplianceLabel(locale, "ad");
            }
            if (aiDisclosureText != null)
            {
                var showAi = comp != null && comp.ai_generated;
                aiDisclosureText.gameObject.SetActive(showAi);
                aiDisclosureText.text = showAi ? (comp.ai_disclosure_text ?? "AI-generated") : "";
            }
            if (whyThisAdButton != null)
            {
                var showWhy = comp != null && comp.why_this_ad_required && !string.IsNullOrEmpty(comp.why_this_ad_url);
                whyThisAdButton.gameObject.SetActive(showWhy);
            }
            if (whyThisAdText != null)
            {
                var showWhy = comp != null && comp.why_this_ad_required && !string.IsNullOrEmpty(comp.why_this_ad_url);
                whyThisAdText.gameObject.SetActive(showWhy);
                whyThisAdText.text = showWhy ? AdsosCore.LocalizedComplianceLabel(locale, "why") : "";
            }
            if (doNotSellButton != null)
            {
                doNotSellButton.gameObject.SetActive(comp != null && comp.do_not_sell_link);
            }
            if (doNotSellText != null)
            {
                var showDns = comp != null && comp.do_not_sell_link;
                doNotSellText.gameObject.SetActive(showDns);
                doNotSellText.text = showDns ? AdsosCore.LocalizedComplianceLabel(locale, "dns") : "";
            }
            if (reportButton != null)
            {
                reportButton.gameObject.SetActive(true);
            }
            if (reportText != null)
            {
                reportText.gameObject.SetActive(true);
                reportText.text = AdsosCore.LocalizedComplianceLabel(locale, "report");
            }
            if (closeButton != null)
            {
                closeButton.gameObject.SetActive(comp != null && comp.one_click_close_required);
            }
        }

        public void OnAdClicked()
        {
            if (_passbackActive || _activeDecision == null || client == null) return;
            long elapsedMs = _renderedAtRealtime > 0f ? (long)Mathf.Max(0f, (Time.realtimeSinceStartup - _renderedAtRealtime) * 1000f) : 0L;
            int ratioBps = ComputeCurrentViewportRatioBps();
            var clickPlan = client.ResolveDualTrackClick(_activeDecision);
            if (clickPlan == null || clickPlan.shouldPostAsyncClick)
            {
                client.StartCoroutine(client.TrackClick(_activeDecision, elapsedMs, ratioBps));
            }
            if (clickPlan != null && !string.IsNullOrEmpty(clickPlan.url))
            {
                Application.OpenURL(clickPlan.url);
            }
            else
            {
                client.OpenSafeLanding(_activeDecision);
            }
        }

        public void OnWhyThisAdClicked()
        {
            var url = _activeDecision?.compliance?.why_this_ad_url;
            if (!string.IsNullOrEmpty(url) &&
                (url.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                 url.StartsWith("http://", StringComparison.OrdinalIgnoreCase)))
            {
                Application.OpenURL(url);
            }
        }

        public void OnDoNotSellClicked()
        {
            if (_activeDecision != null)
            {
                OnDoNotSell?.Invoke(_activeDecision);
            }
        }

        public void OnReportClicked(string reasonCode = "misleading", string action = "report")
        {
            if (_activeDecision == null || client == null) return;
            var d = _activeDecision;
            StopActiveRoutines();
            client.StartCoroutine(client.ReportAdFeedback(d, reasonCode, action, "", _lastSiteId, _lastZoneId, _lastPublisherId));
            OnReportFeedback?.Invoke(d, reasonCode, action);
            _activeDecision = null;
            gameObject.SetActive(false);
        }

        public void OnCloseClicked()
        {
            StopActiveRoutines();
            if (_activeDecision != null && !_rendered && !_passbackActive && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_activeDecision, "user_closed"));
            }
            _activeDecision = null;
            gameObject.SetActive(false);
            OnClosed?.Invoke();
        }

        private IEnumerator ObserveViewabilityCoroutine(AdsosDecision decision)
        {
            bool anchored = false;
            float continuousMs = 0f;
            float minVisibleMs = (string.Equals(decision.kind, "video", StringComparison.OrdinalIgnoreCase) || !string.IsNullOrEmpty(decision.videoUrl)) ? 2050f : 1050f;
            var wait = new WaitForSeconds(0.1f);
            while (_activeDecision == decision)
            {
                yield return wait;
                int ratioBps = ComputeCurrentViewportRatioBps();
                bool visibleNow = _foreground && _focused && gameObject.activeInHierarchy && ratioBps >= 5000;
                if (!visibleNow)
                {
                    continuousMs = 0f;
                    continue;
                }
                if (!anchored)
                {
                    anchored = true;
                    yield return client.TrackViewability(decision, ratioBps, 0, _viewAnchorSig, _firstViewableAt, (sig, firstAt) =>
                    {
                        if (!string.IsNullOrEmpty(sig)) { _viewAnchorSig = sig; _firstViewableAt = firstAt; }
                    });
                }
                continuousMs += 100f;
                if (continuousMs >= minVisibleMs)
                {
                    yield return client.TrackViewability(decision, ratioBps, (long)continuousMs, _viewAnchorSig, _firstViewableAt);
                    yield break;
                }
            }
        }

        private int ComputeCurrentViewportRatioBps()
        {
            var rt = transform as RectTransform;
            if (rt == null) return 0;
            var corners = new Vector3[4];
            rt.GetWorldCorners(corners);
            float minX = corners[0].x, maxX = corners[2].x;
            float minY = corners[0].y, maxY = corners[2].y;
            return AdsosCore.ComputeRectVisibilityBps(minX, minY, maxX, maxY, Screen.width, Screen.height);
        }

        private void StopActiveRoutines()
        {
            if (_loadRoutine != null) { StopCoroutine(_loadRoutine); _loadRoutine = null; }
            if (_viewRoutine != null) { StopCoroutine(_viewRoutine); _viewRoutine = null; }
        }

        private void OnDestroy()
        {
            StopActiveRoutines();
            if (_activeDecision != null && !_rendered && !_passbackActive && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_activeDecision, "view_destroyed"));
            }
            _activeDecision = null;
        }
    }
}
