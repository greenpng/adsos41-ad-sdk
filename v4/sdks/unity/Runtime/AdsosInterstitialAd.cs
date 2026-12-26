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
        private Image _cardImage;
        private RawImage _heroImage;
        private Text _adPillText;
        private Image _adPillImage;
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

            _overlayRoot = new GameObject("AdsosInterstitialOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _overlayRoot.transform.SetParent(transform, false);
            var rootRt = _overlayRoot.GetComponent<RectTransform>();
            rootRt.anchorMin = Vector2.zero;
            rootRt.anchorMax = Vector2.one;
            rootRt.offsetMin = Vector2.zero;
            rootRt.offsetMax = Vector2.zero;
            _overlayRoot.GetComponent<Image>().color = new Color(0.008f, 0.024f, 0.09f, 0.84f);

            var cardGo = new GameObject("StageCard", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            cardGo.transform.SetParent(_overlayRoot.transform, false);
            var cardRt = cardGo.GetComponent<RectTransform>();
            cardRt.anchorMin = new Vector2(0.5f, 0.5f);
            cardRt.anchorMax = new Vector2(0.5f, 0.5f);
            cardRt.pivot = new Vector2(0.5f, 0.5f);
            cardRt.sizeDelta = new Vector2(360f, 480f);
            _cardImage = cardGo.GetComponent<Image>();
            _cardImage.color = new Color(0.059f, 0.09f, 0.165f, 1f);

            var heroGo = new GameObject("HeroMedia", typeof(RectTransform), typeof(CanvasRenderer), typeof(RawImage));
            heroGo.transform.SetParent(cardGo.transform, false);
            var heroRt = heroGo.GetComponent<RectTransform>();
            heroRt.anchorMin = new Vector2(0f, 1f);
            heroRt.anchorMax = new Vector2(1f, 1f);
            heroRt.pivot = new Vector2(0.5f, 1f);
            heroRt.anchoredPosition = Vector2.zero;
            heroRt.sizeDelta = new Vector2(0f, 220f);
            _heroImage = heroGo.GetComponent<RawImage>();
            _heroImage.color = new Color(0.118f, 0.161f, 0.231f, 1f);

            var adPillGo = new GameObject("AdChoicesPill", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            adPillGo.transform.SetParent(cardGo.transform, false);
            var pillRt = adPillGo.GetComponent<RectTransform>();
            pillRt.anchorMin = new Vector2(0f, 1f);
            pillRt.anchorMax = new Vector2(0f, 1f);
            pillRt.pivot = new Vector2(0f, 1f);
            pillRt.anchoredPosition = new Vector2(12f, -12f);
            pillRt.sizeDelta = new Vector2(76f, 22f);
            _adPillImage = adPillGo.GetComponent<Image>();
            _adPillImage.color = new Color(0.059f, 0.09f, 0.165f, 0.72f);
            _adPillText = AdsosUnityStyleBridge.CreateLabel(adPillGo.transform, "Label", "Ad · ⓘ", 10, Color.white, TextAnchor.MiddleCenter, FontStyle.Bold);
            _adPillText.rectTransform.anchorMin = Vector2.zero;
            _adPillText.rectTransform.anchorMax = Vector2.one;
            _adPillText.rectTransform.offsetMin = Vector2.zero;
            _adPillText.rectTransform.offsetMax = Vector2.zero;

            _closeButton = AdsosUnityStyleBridge.CreatePillButton(
                cardGo.transform, "CloseButton", "5s", new Color(0.059f, 0.09f, 0.165f, 0.82f),
                Color.white, 13, new Vector2(44f, 44f), out _closeLabel);
            var crt = _closeButton.GetComponent<RectTransform>();
            crt.anchorMin = new Vector2(1f, 1f);
            crt.anchorMax = new Vector2(1f, 1f);
            crt.pivot = new Vector2(1f, 1f);
            crt.anchoredPosition = new Vector2(-10f, -10f);
            _closeButton.onClick.AddListener(AttemptClose);

            _sponsorText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Sponsor", "SPONSORED", 11, new Color(0.58f, 0.639f, 0.722f, 1f), TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_sponsorText.rectTransform, new Vector2(18f, -236f), new Vector2(324f, 18f));

            _titleText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Title", "Featured Experience", 18, Color.white, TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_titleText.rectTransform, new Vector2(18f, -258f), new Vector2(324f, 52f));

            _bodyText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "Body", "Discover this curated offer.", 13, new Color(0.796f, 0.835f, 0.882f, 1f), TextAnchor.UpperLeft, FontStyle.Normal);
            PositionRect(_bodyText.rectTransform, new Vector2(18f, -314f), new Vector2(324f, 64f));

            _promoText = AdsosUnityStyleBridge.CreateLabel(cardGo.transform, "PromoCode", "", 11, new Color(0.145f, 0.388f, 0.922f, 1f), TextAnchor.MiddleLeft, FontStyle.Bold);
            PositionRect(_promoText.rectTransform, new Vector2(18f, -384f), new Vector2(324f, 22f));
            _promoText.gameObject.SetActive(false);

            _ctaButton = AdsosUnityStyleBridge.CreatePillButton(
                cardGo.transform, "CtaButton", "Learn more", new Color(0.145f, 0.388f, 0.922f, 1f),
                Color.white, 15, new Vector2(324f, 44f), out _ctaLabel);
            _ctaImage = _ctaButton.GetComponent<Image>();
            var ctaRt = _ctaButton.GetComponent<RectTransform>();
            ctaRt.anchorMin = new Vector2(0.5f, 0f);
            ctaRt.anchorMax = new Vector2(0.5f, 0f);
            ctaRt.pivot = new Vector2(0.5f, 0f);
            ctaRt.anchoredPosition = new Vector2(0f, 18f);
            _ctaButton.onClick.AddListener(OnCtaClicked);

            _overlayRoot.SetActive(false);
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
            int secs = overrideCountdownSeconds.HasValue ? overrideCountdownSeconds.Value : tokens.CountdownSeconds;
            _countdown = new AdsosCountdownState(secs);

            if (_cardImage != null) _cardImage.color = AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba);
            if (_adPillImage != null) _adPillImage.color = AdsosUnityStyleBridge.ToUnityColor(tokens.BadgeBgRgba);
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
            if (_decision != null && !_rendered && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_decision, "view_destroyed"));
            }
        }
    }
}
