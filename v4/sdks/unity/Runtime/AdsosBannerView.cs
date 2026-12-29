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
        public bool autoCreateCommercialUI = true;

        private Image _cardBackground;
        private Image _adPillBackground;
        private Button _adPillButton;
        private GameObject _feedbackOverlay;
        private Text _feedbackConfirmationText;
        private GameObject _feedbackButtonsRow;
        private Text _fallbackTitleText;
        private bool _listenersWired;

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
        private Coroutine _closeDelayRoutine;
        private bool _closeUnlocked = true;

        private void Awake()
        {
            if (autoCreateCommercialUI)
            {
                EnsureCommercialUI();
            }
            WireButtonListeners();
        }

        /// <summary>
        /// Programmatically builds a sleek commercial UGUI banner hierarchy (rounded card surface,
        /// full-bleed RawImage, floating translucent `#B30F172A` AdChoices corner pill `Ad · ⓘ`,
        /// 44x44 close touch target, and in-frame frosted feedback panel) when inspector fields are unwired.
        /// Preserves 0px height inflation and full backward compatibility with custom inspector prefabs.
        /// </summary>
        public void EnsureCommercialUI()
        {
            var rootRt = transform as RectTransform;
            if (rootRt == null) return;
            var parentCanvas = GetComponentInParent<Canvas>();
            if (parentCanvas != null)
            {
                AdsosUnityStyleBridge.EnsureResponsiveCanvasScaler(parentCanvas.transform);
            }

            if (_cardBackground == null)
            {
                _cardBackground = GetComponent<Image>();
                if (_cardBackground == null)
                {
                    _cardBackground = gameObject.AddComponent<Image>();
                }
                _cardBackground.color = new Color(1f, 1f, 1f, 1f);
            }

            if (targetImage == null)
            {
                var imgGo = new GameObject("AdsosBannerMedia", typeof(RectTransform), typeof(CanvasRenderer), typeof(RawImage), typeof(AspectRatioFitter));
                imgGo.transform.SetParent(transform, false);
                var imgRt = imgGo.GetComponent<RectTransform>();
                imgRt.anchorMin = Vector2.zero;
                imgRt.anchorMax = Vector2.one;
                imgRt.offsetMin = Vector2.zero;
                imgRt.offsetMax = Vector2.zero;
                targetImage = imgGo.GetComponent<RawImage>();
                targetImage.color = new Color(1f, 1f, 1f, 0f);
                var arf = imgGo.GetComponent<AspectRatioFitter>();
                arf.aspectMode = AspectRatioFitter.AspectMode.FitInParent;
            }

            if (adClickButton == null)
            {
                adClickButton = targetImage.GetComponent<Button>();
                if (adClickButton == null)
                {
                    adClickButton = targetImage.gameObject.AddComponent<Button>();
                }
                adClickButton.transition = Selectable.Transition.None;
            }

            if (_fallbackTitleText == null)
            {
                _fallbackTitleText = AdsosUnityStyleBridge.CreateLabel(
                    transform, "AdsosFallbackTitle", "", 13, new Color(0.059f, 0.09f, 0.165f, 1f),
                    TextAnchor.MiddleLeft, FontStyle.Bold);
                var trt = _fallbackTitleText.rectTransform;
                trt.anchorMin = new Vector2(0f, 0f);
                trt.anchorMax = new Vector2(1f, 1f);
                trt.offsetMin = new Vector2(12f, 4f);
                trt.offsetMax = new Vector2(-108f, -4f);
                _fallbackTitleText.raycastTarget = false;
            }

            // Sleek floating top-right translucent AdChoices corner pill ("Ad · ⓘ") — 0px height inflation.
            if (adLabelText == null)
            {
                var pillBgColor = new Color(0.059f, 0.09f, 0.165f, 0.70f);
                _adPillButton = AdsosUnityStyleBridge.CreatePillButton(
                    transform, "AdsosAdChoicesPill", "Ad · ⓘ", pillBgColor,
                    new Color(0.973f, 0.98f, 0.988f, 1f), 10, new Vector2(64f, 18f), out adLabelText);
                _adPillBackground = _adPillButton.GetComponent<Image>();
                var prt = _adPillButton.GetComponent<RectTransform>();
                prt.anchorMin = new Vector2(1f, 1f);
                prt.anchorMax = new Vector2(1f, 1f);
                prt.pivot = new Vector2(1f, 1f);
                prt.anchoredPosition = new Vector2(-4f, -4f);
                _adPillButton.onClick.AddListener(OpenFeedbackOverlay);
            }

            // 44x44pt close target at top-right when one_click_close_required == true.
            if (closeButton == null)
            {
                Text closeLbl;
                closeButton = AdsosUnityStyleBridge.CreatePillButton(
                    transform, "AdsosCloseButton", "×", new Color(0.059f, 0.09f, 0.165f, 0.78f),
                    Color.white, 14, new Vector2(44f, 44f), out closeLbl);
                var crt = closeButton.GetComponent<RectTransform>();
                crt.anchorMin = new Vector2(1f, 1f);
                crt.anchorMax = new Vector2(1f, 1f);
                crt.pivot = new Vector2(1f, 1f);
                crt.anchoredPosition = new Vector2(-2f, -2f);
                closeButton.gameObject.SetActive(false);
            }

            // In-frame horizontally scrollable translucent feedback overlay panel (never overflows 320x50 strips).
            if (_feedbackOverlay == null)
            {
                _feedbackOverlay = new GameObject("AdsosFeedbackOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(RectMask2D));
                _feedbackOverlay.transform.SetParent(transform, false);
                var ort = _feedbackOverlay.GetComponent<RectTransform>();
                ort.anchorMin = Vector2.zero;
                ort.anchorMax = Vector2.one;
                ort.offsetMin = Vector2.zero;
                ort.offsetMax = Vector2.zero;
                AdsosUnityStyleBridge.ApplyRoundedImage(_feedbackOverlay.GetComponent<Image>(), new Color(0.059f, 0.09f, 0.165f, 0.93f), 8f);

                var scrollGo = new GameObject("FeedbackScroll", typeof(RectTransform), typeof(ScrollRect));
                scrollGo.transform.SetParent(_feedbackOverlay.transform, false);
                var srt = scrollGo.GetComponent<RectTransform>();
                srt.anchorMin = Vector2.zero;
                srt.anchorMax = Vector2.one;
                srt.offsetMin = new Vector2(4f, 4f);
                srt.offsetMax = new Vector2(-4f, -4f);
                var scroll = scrollGo.GetComponent<ScrollRect>();
                scroll.horizontal = true;
                scroll.vertical = false;
                scroll.movementType = ScrollRect.MovementType.Clamped;

                _feedbackButtonsRow = new GameObject("Actions", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(ContentSizeFitter));
                _feedbackButtonsRow.transform.SetParent(scrollGo.transform, false);
                var hrt = _feedbackButtonsRow.GetComponent<RectTransform>();
                hrt.anchorMin = new Vector2(0f, 0.5f);
                hrt.anchorMax = new Vector2(0f, 0.5f);
                hrt.pivot = new Vector2(0f, 0.5f);
                hrt.anchoredPosition = Vector2.zero;
                hrt.sizeDelta = new Vector2(300f, 30f);
                var hlg = _feedbackButtonsRow.GetComponent<HorizontalLayoutGroup>();
                hlg.spacing = 4f;
                hlg.childAlignment = TextAnchor.MiddleCenter;
                hlg.childControlWidth = false;
                hlg.childControlHeight = false;
                var csf = _feedbackButtonsRow.GetComponent<ContentSizeFitter>();
                csf.horizontalFit = ContentSizeFitter.FitMode.PreferredSize;
                csf.verticalFit = ContentSizeFitter.FitMode.Unconstrained;
                scroll.content = hrt;

                var chipBg = new Color(1f, 1f, 1f, 0.14f);
                Text muteLbl;
                var muteBtn = AdsosUnityStyleBridge.CreatePillButton(_feedbackButtonsRow.transform, "MuteBtn", "Mute", chipBg, Color.white, 10, new Vector2(54f, 26f), out muteLbl);
                muteBtn.onClick.AddListener(() => OnReportClicked("not_interested", "mute"));

                if (reportButton == null)
                {
                    reportButton = AdsosUnityStyleBridge.CreatePillButton(_feedbackButtonsRow.transform, "ReportBtn", "Report", chipBg, Color.white, 10, new Vector2(56f, 26f), out reportText);
                }
                if (whyThisAdButton == null)
                {
                    whyThisAdButton = AdsosUnityStyleBridge.CreatePillButton(_feedbackButtonsRow.transform, "WhyBtn", "Why ad", new Color(0.22f, 0.74f, 0.97f, 0.22f), new Color(0.22f, 0.74f, 0.97f, 1f), 10, new Vector2(62f, 26f), out whyThisAdText);
                }
                if (doNotSellButton == null)
                {
                    doNotSellButton = AdsosUnityStyleBridge.CreatePillButton(_feedbackButtonsRow.transform, "DnsBtn", "Privacy", chipBg, Color.white, 10, new Vector2(60f, 26f), out doNotSellText);
                }
                Text cancelLbl;
                var cancelBtn = AdsosUnityStyleBridge.CreatePillButton(_feedbackButtonsRow.transform, "CancelBtn", "×", new Color(1f, 1f, 1f, 0.10f), Color.white, 12, new Vector2(26f, 26f), out cancelLbl);
                cancelBtn.onClick.AddListener(CloseFeedbackOverlay);

                _feedbackConfirmationText = AdsosUnityStyleBridge.CreateLabel(
                    _feedbackOverlay.transform, "FeedbackConfirmed", "Ad closed · Feedback received ✓",
                    11, Color.white, TextAnchor.MiddleCenter, FontStyle.Bold);
                var cfrt = _feedbackConfirmationText.rectTransform;
                cfrt.anchorMin = Vector2.zero;
                cfrt.anchorMax = Vector2.one;
                cfrt.offsetMin = new Vector2(8f, 4f);
                cfrt.offsetMax = new Vector2(-8f, -4f);
                _feedbackConfirmationText.gameObject.SetActive(false);

                _feedbackOverlay.SetActive(false);
            }
        }

        private void WireButtonListeners()
        {
            if (_listenersWired) return;
            _listenersWired = true;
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

        public void OpenFeedbackOverlay()
        {
            if (_feedbackOverlay == null || _activeDecision == null) return;
            if (_feedbackButtonsRow != null) _feedbackButtonsRow.SetActive(true);
            if (_feedbackConfirmationText != null) _feedbackConfirmationText.gameObject.SetActive(false);
            _feedbackOverlay.SetActive(true);
            _feedbackOverlay.transform.SetAsLastSibling();
        }

        public void CloseFeedbackOverlay()
        {
            if (_feedbackOverlay != null) _feedbackOverlay.SetActive(false);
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
                        targetImage.color = Color.white;
                        var arf = targetImage.GetComponent<AspectRatioFitter>();
                        if (arf != null && _loadedTexture.height > 0)
                        {
                            arf.aspectRatio = (float)_loadedTexture.width / (float)_loadedTexture.height;
                        }
                    }
                    if (_fallbackTitleText != null)
                    {
                        _fallbackTitleText.gameObject.SetActive(false);
                    }
                }
            }

            _viewAnchorSig = filled.viewAnchorToken ?? "";
            _firstViewableAt = "";
            var zc = AdsosUnityStyleBridge.ResolveZoneControls(filled);
            var needsPixelGate = requireViewportPixelForImpression ||
                string.Equals(filled.format, "native_feed", StringComparison.OrdinalIgnoreCase) ||
                (zc != null && zc.appNativeRequireViewport1px);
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
            var tokens = AdsosUnityStyleBridge.ResolveTokens(decision);
            if (_cardBackground != null)
            {
                AdsosUnityStyleBridge.ApplyRoundedImage(_cardBackground, AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba), tokens.CornerRadiusPx);
            }
            if (_adPillBackground != null)
            {
                AdsosUnityStyleBridge.ApplyRoundedImage(_adPillBackground, AdsosUnityStyleBridge.ToUnityColor(tokens.BadgeBgRgba), 9f);
            }
            if (_fallbackTitleText != null)
            {
                var showFallbackText = string.IsNullOrEmpty(decision?.imageUrl);
                _fallbackTitleText.gameObject.SetActive(showFallbackText);
                _fallbackTitleText.text = !string.IsNullOrEmpty(decision?.title) ? decision.title : AdsosCore.LocalizedComplianceLabel(locale, "ad");
                _fallbackTitleText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.TextRgba);
            }
            if (_feedbackOverlay != null)
            {
                _feedbackOverlay.SetActive(false);
            }

            var comp = decision?.compliance;
            var zc = AdsosUnityStyleBridge.ResolveZoneControls(decision);
            var mandatoryClose = comp != null && comp.one_click_close_required;
            var showClose = mandatoryClose || (zc != null && zc.closeable);
            int delaySec = mandatoryClose ? 0 : (zc != null && zc.closeDelaySec > 0 ? Math.Min(5, zc.closeDelaySec) : 0);
            _closeUnlocked = delaySec <= 0;
            if (_closeDelayRoutine != null) { StopCoroutine(_closeDelayRoutine); _closeDelayRoutine = null; }
            if (showClose && delaySec > 0 && gameObject.activeInHierarchy)
            {
                _closeDelayRoutine = StartCoroutine(UnlockCloseAfterDelayCoroutine(delaySec));
            }
            if (adLabelText != null)
            {
                var showLabel = comp == null || comp.ad_label_required || !string.IsNullOrEmpty(comp.ad_label_text);
                adLabelText.gameObject.SetActive(showLabel);
                var rawAdLabel = !string.IsNullOrEmpty(comp?.ad_label_text)
                    ? comp.ad_label_text
                    : AdsosCore.LocalizedComplianceLabel(locale, "ad");
                adLabelText.text = _adPillButton != null ? (rawAdLabel + " · ⓘ") : rawAdLabel;
                adLabelText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.BadgeTextRgba);
            }
            if (_adPillButton != null)
            {
                var prt = _adPillButton.GetComponent<RectTransform>();
                if (prt != null)
                {
                    prt.anchoredPosition = new Vector2(showClose ? -48f : -4f, -4f);
                }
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
                closeButton.gameObject.SetActive(showClose);
                closeButton.interactable = _closeUnlocked;
            }
        }

        private IEnumerator UnlockCloseAfterDelayCoroutine(int delaySec)
        {
            yield return new WaitForSeconds(delaySec);
            _closeUnlocked = true;
            if (closeButton != null) closeButton.interactable = true;
            _closeDelayRoutine = null;
        }

        public void OnAdClicked()
        {
            if (_passbackActive || _activeDecision == null || client == null) return;
            var d = _activeDecision;
            long elapsedMs = _renderedAtRealtime > 0f ? (long)Mathf.Max(0f, (Time.realtimeSinceStartup - _renderedAtRealtime) * 1000f) : 0L;
            int ratioBps = ComputeCurrentViewportRatioBps();
            var clickPlan = client.ResolveDualTrackClick(d);
            if (clickPlan == null || clickPlan.shouldPostAsyncClick)
            {
                client.StartCoroutine(client.TrackClick(d, elapsedMs, ratioBps));
            }
            if (d.hideAfterClickSec > 0)
            {
                StopActiveRoutines();
                gameObject.SetActive(false);
            }
            if (clickPlan != null && !string.IsNullOrEmpty(clickPlan.url))
            {
                Application.OpenURL(clickPlan.url);
            }
            else
            {
                client.OpenSafeLanding(d);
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
            if (!_closeUnlocked) return;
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
            if (_closeDelayRoutine != null) { StopCoroutine(_closeDelayRoutine); _closeDelayRoutine = null; }
        }

        private void OnDestroy()
        {
            StopActiveRoutines();
            if (_loadedTexture != null)
            {
                Destroy(_loadedTexture);
                _loadedTexture = null;
            }
            if (_activeDecision != null && !_rendered && !_passbackActive && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_activeDecision, "view_destroyed"));
            }
            _activeDecision = null;
        }
    }
}
