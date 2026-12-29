using System;
using System.Collections;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.UI;

namespace Adsos.Sdk
{
    /// <summary>
    /// AdsOS 4.1 Unity commercial full-screen Interstitial Ad component.
    /// Renders a translucent dark scrim, centered rounded stage card styled with `adsos.ad-style/v1`,
    /// countdown-locked 44x44 circular close button, branded End-Card, and full tracking lifecycle.
    /// </summary>
    public sealed class AdsosInterstitialAd : MonoBehaviour
    {
        public AdsosClient client;
        public string locale = "en";
        public bool autoCreateCommercialUI = true;

        public event Action<AdsosDecision> OnLoaded;
        public event Action OnShown;
        public event Action<string> OnClicked;
        public event Action OnDismissed;
        public event Action<string> OnError;

        private AdsosDecision _decision;
        private AdsosCountdownState _countdown;
        private bool _rendered;
        private bool _isShowing;
        private float _shownAtRealtime;
        private Coroutine _countdownRoutine;
        private Texture2D _heroTexture;

        private GameObject _overlayRoot;
        private GameObject _feedbackOverlay;
        private Image _cardImage;
        private RawImage _heroImage;
        private Text _adPillText;
        private Image _adPillImage;
        private Button _adPillButton;
        private Button _closeButton;
        private Text _closeLabel;
        private Text _sponsorText;
        private Text _titleText;
        private Text _bodyText;
        private Text _promoText;
        private Button _ctaButton;
        private Image _ctaImage;
        private Text _ctaLabel;

        public bool IsShowing => _isShowing;
        public bool IsCloseUnlocked => _countdown == null || _countdown.IsCloseUnlocked;
        public int RemainingCountdownSeconds => _countdown != null ? _countdown.RemainingSeconds : 0;

        public void EnsureCommercialUI()
        {
            if (_overlayRoot != null) return;
            AdsosUnityStyleBridge.EnsureResponsiveCanvasScaler(transform);

            _overlayRoot = new GameObject("AdsosInterstitialOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _overlayRoot.transform.SetParent(transform, false);
            var rootRt = _overlayRoot.GetComponent<RectTransform>();
            rootRt.anchorMin = Vector2.zero;
            rootRt.anchorMax = Vector2.one;
            rootRt.offsetMin = Vector2.zero;
            rootRt.offsetMax = Vector2.zero;
            _overlayRoot.GetComponent<Image>().color = new Color(0.008f, 0.024f, 0.09f, 0.84f);

            var safeGo = new GameObject("SafeAreaContainer", typeof(RectTransform));
            safeGo.transform.SetParent(_overlayRoot.transform, false);
            var safeRt = safeGo.GetComponent<RectTransform>();
            AdsosUnityStyleBridge.ApplySafeArea(safeRt);

            var scrollGo = new GameObject("ScrollStage", typeof(RectTransform), typeof(ScrollRect), typeof(RectMask2D));
            scrollGo.transform.SetParent(safeGo.transform, false);
            var scrollRt = scrollGo.GetComponent<RectTransform>();
            scrollRt.anchorMin = Vector2.zero;
            scrollRt.anchorMax = Vector2.one;
            scrollRt.offsetMin = new Vector2(12f, 12f);
            scrollRt.offsetMax = new Vector2(-12f, -12f);
            var stageScroll = scrollGo.GetComponent<ScrollRect>();
            stageScroll.horizontal = false;
            stageScroll.vertical = true;

            var cardGo = new GameObject("StageCard", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(RectMask2D));
            cardGo.transform.SetParent(scrollGo.transform, false);
            var cardRt = cardGo.GetComponent<RectTransform>();
            cardRt.anchorMin = new Vector2(0.5f, 0.5f);
            cardRt.anchorMax = new Vector2(0.5f, 0.5f);
            cardRt.pivot = new Vector2(0.5f, 0.5f);
            cardRt.sizeDelta = new Vector2(348f, 480f);
            stageScroll.content = cardRt;
            _cardImage = cardGo.GetComponent<Image>();
            AdsosUnityStyleBridge.ApplyRoundedImage(_cardImage, new Color(0.059f, 0.09f, 0.165f, 1f), 16f);

            var heroViewportGo = new GameObject("HeroViewport", typeof(RectTransform), typeof(RectMask2D));
            heroViewportGo.transform.SetParent(cardGo.transform, false);
            var hvRt = heroViewportGo.GetComponent<RectTransform>();
            hvRt.anchorMin = new Vector2(0f, 1f);
            hvRt.anchorMax = new Vector2(1f, 1f);
            hvRt.pivot = new Vector2(0.5f, 1f);
            hvRt.anchoredPosition = Vector2.zero;
            hvRt.sizeDelta = new Vector2(0f, 220f);

            var heroGo = new GameObject("HeroMedia", typeof(RectTransform), typeof(CanvasRenderer), typeof(RawImage), typeof(AspectRatioFitter));
            heroGo.transform.SetParent(heroViewportGo.transform, false);
            var heroRt = heroGo.GetComponent<RectTransform>();
            heroRt.anchorMin = Vector2.zero;
            heroRt.anchorMax = Vector2.one;
            heroRt.offsetMin = Vector2.zero;
            heroRt.offsetMax = Vector2.zero;
            _heroImage = heroGo.GetComponent<RawImage>();
            _heroImage.color = new Color(0.118f, 0.161f, 0.231f, 1f);
            heroGo.GetComponent<AspectRatioFitter>().aspectMode = AspectRatioFitter.AspectMode.FitInParent;

            _adPillButton = AdsosUnityStyleBridge.CreatePillButton(
                cardGo.transform, "AdChoicesPill", "Ad · ⓘ", new Color(0.059f, 0.09f, 0.165f, 0.72f),
                Color.white, 10, new Vector2(76f, 24f), out _adPillText, 12f);
            _adPillImage = _adPillButton.GetComponent<Image>();
            var pillRt = _adPillButton.GetComponent<RectTransform>();
            pillRt.anchorMin = new Vector2(0f, 1f);
            pillRt.anchorMax = new Vector2(0f, 1f);
            pillRt.pivot = new Vector2(0f, 1f);
            pillRt.anchoredPosition = new Vector2(12f, -12f);
            _adPillButton.onClick.AddListener(ToggleFeedbackOverlay);

            _closeButton = AdsosUnityStyleBridge.CreatePillButton(
                cardGo.transform, "CloseButton", "5s", new Color(0.059f, 0.09f, 0.165f, 0.82f),
                Color.white, 13, new Vector2(44f, 44f), out _closeLabel, 22f);
            var crt = _closeButton.GetComponent<RectTransform>();
            crt.anchorMin = new Vector2(1f, 1f);
            crt.anchorMax = new Vector2(1f, 1f);
            crt.pivot = new Vector2(1f, 1f);
            crt.anchoredPosition = new Vector2(-10f, -10f);
            _closeButton.onClick.AddListener(AttemptClose);

            _sponsorText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Sponsor", "SPONSORED", 11, new Color(0.58f, 0.639f, 0.722f, 1f), TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_sponsorText.rectTransform, new Vector2(18f, -236f), new Vector2(312f, 18f));

            _titleText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Title", "Featured Experience", 18, Color.white, TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_titleText.rectTransform, new Vector2(18f, -258f), new Vector2(312f, 52f));

            _bodyText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Body", "Discover this curated offer.", 13, new Color(0.796f, 0.835f, 0.882f, 1f), TextAnchor.UpperLeft, FontStyle.Normal);
            PositionRect(_bodyText.rectTransform, new Vector2(18f, -314f), new Vector2(312f, 64f));

            _promoText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "PromoCode", "", 11, new Color(0.145f, 0.388f, 0.922f, 1f), TextAnchor.MiddleLeft, FontStyle.Bold);
            PositionRect(_promoText.rectTransform, new Vector2(18f, -384f), new Vector2(312f, 22f));
            _promoText.gameObject.SetActive(false);

            _ctaButton = AdsosUnityStyleBridge.CreatePillButton(
                cardGo.transform, "CtaButton", "Learn more", new Color(0.145f, 0.388f, 0.922f, 1f),
                Color.white, 15, new Vector2(312f, 44f), out _ctaLabel, 22f);
            _ctaImage = _ctaButton.GetComponent<Image>();
            var ctaRt = _ctaButton.GetComponent<RectTransform>();
            ctaRt.anchorMin = new Vector2(0.5f, 0f);
            ctaRt.anchorMax = new Vector2(0.5f, 0f);
            ctaRt.pivot = new Vector2(0.5f, 0f);
            ctaRt.anchoredPosition = new Vector2(0f, 18f);
            _ctaButton.onClick.AddListener(OnCtaClicked);

            _feedbackOverlay = new GameObject("FeedbackOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _feedbackOverlay.transform.SetParent(cardGo.transform, false);
            var fbrt = _feedbackOverlay.GetComponent<RectTransform>();
            fbrt.anchorMin = Vector2.zero;
            fbrt.anchorMax = Vector2.one;
            fbrt.offsetMin = Vector2.zero;
            fbrt.offsetMax = Vector2.zero;
            _feedbackOverlay.GetComponent<Image>().color = new Color(0.059f, 0.09f, 0.165f, 0.94f);
            var fbCol = new GameObject("FeedbackActions", typeof(RectTransform), typeof(VerticalLayoutGroup));
            fbCol.transform.SetParent(_feedbackOverlay.transform, false);
            var fbColRt = fbCol.GetComponent<RectTransform>();
            fbColRt.anchorMin = new Vector2(0.5f, 0.5f);
            fbColRt.anchorMax = new Vector2(0.5f, 0.5f);
            fbColRt.sizeDelta = new Vector2(220f, 180f);
            var vlg = fbCol.GetComponent<VerticalLayoutGroup>();
            vlg.spacing = 10f;
            vlg.childAlignment = TextAnchor.MiddleCenter;
            vlg.childControlWidth = false;
            vlg.childControlHeight = false;
            Text t1, t2, t3;
            var muteBtn = AdsosUnityStyleBridge.CreatePillButton(fbCol.transform, "MuteBtn", "Mute this ad", new Color(1f, 1f, 1f, 0.14f), Color.white, 12, new Vector2(190f, 36f), out t1);
            muteBtn.onClick.AddListener(() => { SubmitFeedback("not_interested", "mute"); });
            var repBtn = AdsosUnityStyleBridge.CreatePillButton(fbCol.transform, "ReportBtn", "Report misleading ad", new Color(1f, 1f, 1f, 0.14f), Color.white, 12, new Vector2(190f, 36f), out t2);
            repBtn.onClick.AddListener(() => { SubmitFeedback("misleading", "report"); });
            var cancelBtn = AdsosUnityStyleBridge.CreatePillButton(fbCol.transform, "CancelBtn", "Cancel", new Color(1f, 1f, 1f, 0.08f), Color.white, 12, new Vector2(190f, 36f), out t3);
            cancelBtn.onClick.AddListener(() => { if (_feedbackOverlay != null) _feedbackOverlay.SetActive(false); });
            _feedbackOverlay.SetActive(false);

            _overlayRoot.SetActive(false);
        }

        private void ToggleFeedbackOverlay()
        {
            if (_feedbackOverlay == null) return;
            _feedbackOverlay.SetActive(!_feedbackOverlay.activeSelf);
            if (_feedbackOverlay.activeSelf) _feedbackOverlay.transform.SetAsLastSibling();
        }

        private void SubmitFeedback(string reasonCode, string action)
        {
            if (_feedbackOverlay != null) _feedbackOverlay.SetActive(false);
            if (_decision != null && client != null)
            {
                client.StartCoroutine(client.ReportAdFeedback(_decision, reasonCode, action, "", "", "", ""));
            }
            Dismiss();
        }

        private static void PositionRect(RectTransform rt, Vector2 anchoredPos, Vector2 size)
        {
            rt.anchorMin = new Vector2(0f, 1f);
            rt.anchorMax = new Vector2(0f, 1f);
            rt.pivot = new Vector2(0f, 1f);
            rt.anchoredPosition = anchoredPos;
            rt.sizeDelta = size;
        }

        public void LoadAndShow(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            if (client == null) return;
            StartCoroutine(LoadAndShowCoroutine(siteId, zoneId, publisherId, consent));
        }

        private IEnumerator LoadAndShowCoroutine(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            AdsosDecision filled = null;
            string reqErr = null;
            yield return client.RequestAd(
                siteId, zoneId, publisherId, consent,
                d => filled = d,
                () => filled = null,
                err => reqErr = err
            );
            if (!string.IsNullOrEmpty(reqErr))
            {
                OnError?.Invoke(reqErr);
                yield break;
            }
            if (filled == null || filled.passback)
            {
                yield break;
            }
            OnLoaded?.Invoke(filled);
            ShowDecision(filled);
        }

        public void ShowDecision(AdsosDecision decision, int? overrideCountdownSeconds = null)
        {
            if (decision == null || decision.passback) return;
            if (autoCreateCommercialUI) EnsureCommercialUI();

            _decision = decision;
            _rendered = false;
            var tokens = AdsosUnityStyleBridge.ResolveTokens(decision);
            var zc = AdsosUnityStyleBridge.ResolveZoneControls(decision);
            bool hasExplicitDelay = overrideCountdownSeconds.HasValue || (zc != null && zc.closeDelaySec >= 0);
            bool oneClickClose = decision.compliance != null && decision.compliance.one_click_close_required;
            int secs = hasExplicitDelay
                ? (overrideCountdownSeconds.HasValue ? overrideCountdownSeconds.Value : tokens.CountdownSeconds)
                : (oneClickClose ? 0 : tokens.CountdownSeconds);
            _countdown = new AdsosCountdownState(secs);

            if (_cardImage != null) AdsosUnityStyleBridge.ApplyRoundedImage(_cardImage, AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba), Mathf.Max(12f, tokens.CornerRadiusPx));
            if (_adPillImage != null) AdsosUnityStyleBridge.ApplyRoundedImage(_adPillImage, AdsosUnityStyleBridge.ToUnityColor(tokens.BadgeBgRgba), 12f);
            if (_adPillText != null)
            {
                var adLbl = !string.IsNullOrEmpty(decision.compliance?.ad_label_text)
                    ? decision.compliance.ad_label_text
                    : AdsosCore.LocalizedComplianceLabel(locale, "ad");
                _adPillText.text = adLbl + " · ⓘ";
                _adPillText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.BadgeTextRgba);
            }
            if (_sponsorText != null)
            {
                _sponsorText.text = !string.IsNullOrEmpty(decision.sponsor) ? decision.sponsor.ToUpperInvariant() : "SPONSORED";
                _sponsorText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.MutedTextRgba);
            }
            if (_titleText != null)
            {
                _titleText.text = !string.IsNullOrEmpty(decision.title) ? decision.title : "Featured Experience";
                _titleText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.TextRgba);
            }
            if (_bodyText != null)
            {
                _bodyText.text = !string.IsNullOrEmpty(decision.body) ? decision.body : "Tap below to explore this offer.";
                _bodyText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.MutedTextRgba);
            }
            if (_promoText != null)
            {
                var promo = (decision.promoCode ?? "").Trim();
                _promoText.gameObject.SetActive(!string.IsNullOrEmpty(promo));
                _promoText.text = string.IsNullOrEmpty(promo) ? "" : ("Code: " + promo);
                _promoText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.AccentRgba);
            }
            if (_ctaImage != null) _ctaImage.color = AdsosUnityStyleBridge.ToUnityColor(tokens.CtaBgRgba);
            if (_ctaLabel != null)
            {
                _ctaLabel.text = !string.IsNullOrEmpty(decision.cta) ? decision.cta : tokens.CtaLabel;
                _ctaLabel.color = AdsosUnityStyleBridge.ToUnityColor(tokens.CtaTextRgba);
            }

            UpdateCountdownUI();
            if (_overlayRoot != null)
            {
                _overlayRoot.SetActive(true);
                _overlayRoot.transform.SetAsLastSibling();
            }

            _isShowing = true;
            _rendered = true;
            _shownAtRealtime = Time.realtimeSinceStartup;
            if (client != null)
            {
                client.StartCoroutine(client.TrackImpression(decision, true));
            }
            if (!string.IsNullOrEmpty(decision.imageUrl))
            {
                StartCoroutine(LoadHeroTextureCoroutine(decision.imageUrl));
            }

            OnShown?.Invoke();
            if (_countdownRoutine != null) StopCoroutine(_countdownRoutine);
            if (!_countdown.IsCloseUnlocked)
            {
                _countdownRoutine = StartCoroutine(CountdownCoroutine());
            }
        }

        private IEnumerator LoadHeroTextureCoroutine(string url)
        {
            using (var req = UnityWebRequestTexture.GetTexture(url))
            {
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success && _heroImage != null)
                {
                    _heroTexture = DownloadHandlerTexture.GetContent(req);
                    if (_heroTexture != null)
                    {
                        _heroImage.texture = _heroTexture;
                        _heroImage.color = Color.white;
                        var arf = _heroImage.GetComponent<AspectRatioFitter>();
                        if (arf != null && _heroTexture.height > 0)
                        {
                            arf.aspectRatio = (float)_heroTexture.width / (float)_heroTexture.height;
                        }
                    }
                }
            }
        }

        private IEnumerator CountdownCoroutine()
        {
            var wait = new WaitForSeconds(1f);
            while (_isShowing && _countdown != null && !_countdown.IsCloseUnlocked)
            {
                yield return wait;
                _countdown.TickSecond();
                UpdateCountdownUI();
            }
            _countdownRoutine = null;
        }

        private void UpdateCountdownUI()
        {
            if (_closeLabel != null && _countdown != null)
            {
                _closeLabel.text = _countdown.CloseButtonText;
            }
            if (_closeButton != null && _countdown != null)
            {
                _closeButton.interactable = _countdown.IsCloseUnlocked;
            }
        }

        public void AttemptClose()
        {
            if (!_isShowing || !IsCloseUnlocked) return;
            Dismiss();
        }

        public void OnCtaClicked()
        {
            if (!_isShowing || _decision == null || client == null) return;
            long elapsedMs = (long)Mathf.Max(0f, (Time.realtimeSinceStartup - _shownAtRealtime) * 1000f);
            var clickPlan = client.ResolveDualTrackClick(_decision);
            if (clickPlan == null || clickPlan.shouldPostAsyncClick)
            {
                client.StartCoroutine(client.TrackClick(_decision, elapsedMs, 10000));
            }
            var target = clickPlan != null ? clickPlan.url : AdsosCore.ResolveSafeLanding(_decision.deepLinkUrl, _decision.landingUrl);
            if (!string.IsNullOrEmpty(target))
            {
                Application.OpenURL(target);
                OnClicked?.Invoke(target);
            }
        }

        public void Dismiss()
        {
            if (_countdownRoutine != null)
            {
                StopCoroutine(_countdownRoutine);
                _countdownRoutine = null;
            }
            if (_overlayRoot != null) _overlayRoot.SetActive(false);
            if (_decision != null && !_rendered && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_decision, "user_closed"));
            }
            bool wasShowing = _isShowing;
            _isShowing = false;
            _decision = null;
            if (wasShowing)
            {
                OnDismissed?.Invoke();
            }
        }

        private void OnDestroy()
        {
            if (_countdownRoutine != null) StopCoroutine(_countdownRoutine);
            if (_heroTexture != null)
            {
                Destroy(_heroTexture);
                _heroTexture = null;
            }
            if (_decision != null && !_rendered && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_decision, "view_destroyed"));
            }
        }
    }
}
