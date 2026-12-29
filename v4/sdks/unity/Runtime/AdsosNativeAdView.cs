using System;
using System.Collections;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.UI;

namespace Adsos.Sdk
{
    /// <summary>
    /// AdsOS 4.1 Unity commercial Native &amp; DPA Editorial Card view.
    /// Applies `adsos.ad-style/v1` L1/L2 tokens (including `direction: "row" | "column"`, rounded 9-slice card,
    /// horizontally scrollable DPA product shelf, translucent AdChoices pill `Ad · ⓘ` with in-card feedback sheet,
    /// `>=1px` viewport impression gate, click tracking, and unrendered reservation release).
    /// </summary>
    public sealed class AdsosNativeAdView : MonoBehaviour
    {
        public AdsosClient client;
        public string locale = "en";
        public bool requireViewportPixelForImpression = true;
        public bool autoCreateCommercialUI = true;

        public event Action<AdsosDecision> OnLoaded;
        public event Action<string> OnClicked;
        public event Action<AdsosDecision, string, string> OnReportFeedback;
        public event Action OnClosed;

        private AdsosDecision _decision;
        private bool _rendered;
        private float _renderedAtRealtime;
        private Texture2D _mediaTexture;
        private Coroutine _loadRoutine;
        private Coroutine _impRoutine;

        private Image _cardBackground;
        private HorizontalOrVerticalLayoutGroup _bodyLayout;
        private RawImage _mediaImage;
        private Text _sponsorText;
        private Text _titleText;
        private Text _bodyText;
        private Text _promoText;
        private GameObject _productsShelf;
        private Transform _productsContent;
        private Button _ctaButton;
        private Image _ctaImage;
        private Text _ctaLabel;
        private Button _adPillButton;
        private Text _adPillText;
        private GameObject _feedbackOverlay;

        public void EnsureCommercialUI(bool isRowLayout = false)
        {
            if (_cardBackground != null) return;
            AdsosUnityStyleBridge.EnsureResponsiveCanvasScaler(transform);

            _cardBackground = GetComponent<Image>() ?? gameObject.AddComponent<Image>();
            AdsosUnityStyleBridge.ApplyRoundedImage(_cardBackground, Color.white, 12f);
            if (GetComponent<RectMask2D>() == null) gameObject.AddComponent<RectMask2D>();

            var contentGo = new GameObject("NativeContent", typeof(RectTransform));
            contentGo.transform.SetParent(transform, false);
            var crt = contentGo.GetComponent<RectTransform>();
            crt.anchorMin = Vector2.zero;
            crt.anchorMax = Vector2.one;
            crt.offsetMin = new Vector2(12f, 12f);
            crt.offsetMax = new Vector2(-12f, -12f);

            if (isRowLayout)
            {
                var hlg = contentGo.AddComponent<HorizontalLayoutGroup>();
                hlg.spacing = 10f;
                hlg.childAlignment = TextAnchor.MiddleLeft;
                hlg.childControlWidth = false;
                hlg.childControlHeight = false;
                _bodyLayout = hlg;
            }
            else
            {
                var vlg = contentGo.AddComponent<VerticalLayoutGroup>();
                vlg.spacing = 6f;
                vlg.childAlignment = TextAnchor.UpperLeft;
                vlg.childControlWidth = true;
                vlg.childControlHeight = false;
                _bodyLayout = vlg;
            }

            var mediaBoxGo = new GameObject("MediaViewport", typeof(RectTransform), typeof(RectMask2D), typeof(LayoutElement));
            mediaBoxGo.transform.SetParent(contentGo.transform, false);
            var mle = mediaBoxGo.GetComponent<LayoutElement>();
            mle.preferredWidth = isRowLayout ? 108f : 320f;
            mle.preferredHeight = isRowLayout ? 108f : 148f;

            var mediaGo = new GameObject("Media", typeof(RectTransform), typeof(CanvasRenderer), typeof(RawImage), typeof(AspectRatioFitter));
            mediaGo.transform.SetParent(mediaBoxGo.transform, false);
            var mRt = mediaGo.GetComponent<RectTransform>();
            mRt.anchorMin = Vector2.zero;
            mRt.anchorMax = Vector2.one;
            mRt.offsetMin = Vector2.zero;
            mRt.offsetMax = Vector2.zero;
            _mediaImage = mediaGo.GetComponent<RawImage>();
            _mediaImage.color = new Color(0.945f, 0.961f, 0.976f, 1f);
            mediaGo.GetComponent<AspectRatioFitter>().aspectMode = AspectRatioFitter.AspectMode.FitInParent;

            Transform copyParent = contentGo.transform;
            if (isRowLayout)
            {
                var copyGo = new GameObject("CopyColumn", typeof(RectTransform), typeof(VerticalLayoutGroup), typeof(LayoutElement));
                copyGo.transform.SetParent(contentGo.transform, false);
                var vlg = copyGo.GetComponent<VerticalLayoutGroup>();
                vlg.spacing = 4f;
                vlg.childControlWidth = true;
                vlg.childControlHeight = false;
                copyGo.GetComponent<LayoutElement>().flexibleWidth = 1f;
                copyParent = copyGo.transform;
            }

            _sponsorText = AdsosUnityStyleBridge.CreateLabel(copyParent, "Sponsor", "SPONSORED", 11, new Color(0.278f, 0.333f, 0.412f, 1f), TextAnchor.MiddleLeft, FontStyle.Bold);
            _sponsorText.gameObject.AddComponent<LayoutElement>().preferredHeight = 16f;

            _titleText = AdsosUnityStyleBridge.CreateLabel(copyParent, "Title", "Featured Offer", 15, new Color(0.059f, 0.09f, 0.165f, 1f), TextAnchor.UpperLeft, FontStyle.Bold);
            _titleText.gameObject.AddComponent<LayoutElement>().preferredHeight = 36f;

            _bodyText = AdsosUnityStyleBridge.CreateLabel(copyParent, "Body", "", 12, new Color(0.278f, 0.333f, 0.412f, 1f), TextAnchor.UpperLeft, FontStyle.Normal);
            _bodyText.gameObject.AddComponent<LayoutElement>().preferredHeight = 32f;

            _promoText = AdsosUnityStyleBridge.CreateLabel(copyParent, "PromoCode", "", 11, new Color(0.145f, 0.388f, 0.922f, 1f), TextAnchor.MiddleLeft, FontStyle.Bold);
            _promoText.gameObject.AddComponent<LayoutElement>().preferredHeight = 18f;
            _promoText.gameObject.SetActive(false);

            // Horizontally scrollable DPA product shelf.
            _productsShelf = new GameObject("DpaShelf", typeof(RectTransform), typeof(ScrollRect), typeof(LayoutElement));
            _productsShelf.transform.SetParent(copyParent, false);
            _productsShelf.GetComponent<LayoutElement>().preferredHeight = 76f;
            var scroll = _productsShelf.GetComponent<ScrollRect>();
            scroll.horizontal = true;
            scroll.vertical = false;
            var itemsGo = new GameObject("Items", typeof(RectTransform), typeof(HorizontalLayoutGroup), typeof(ContentSizeFitter));
            itemsGo.transform.SetParent(_productsShelf.transform, false);
            var hlgItems = itemsGo.GetComponent<HorizontalLayoutGroup>();
            hlgItems.spacing = 8f;
            hlgItems.childControlWidth = false;
            hlgItems.childControlHeight = false;
            itemsGo.GetComponent<ContentSizeFitter>().horizontalFit = ContentSizeFitter.FitMode.PreferredSize;
            scroll.content = itemsGo.GetComponent<RectTransform>();
            _productsContent = itemsGo.transform;
            _productsShelf.SetActive(false);

            _ctaButton = AdsosUnityStyleBridge.CreatePillButton(
                copyParent, "CtaButton", "Learn more", new Color(0.145f, 0.388f, 0.922f, 1f),
                Color.white, 13, new Vector2(132f, 36f), out _ctaLabel, 18f);
            _ctaImage = _ctaButton.GetComponent<Image>();
            _ctaButton.gameObject.AddComponent<LayoutElement>().preferredHeight = 36f;
            _ctaButton.onClick.AddListener(OnCtaClicked);

            // Top-right interactive AdChoices corner pill ("Ad · ⓘ").
            _adPillButton = AdsosUnityStyleBridge.CreatePillButton(
                transform, "AdChoicesPill", "Ad · ⓘ", new Color(0.059f, 0.09f, 0.165f, 0.72f),
                Color.white, 10, new Vector2(66f, 20f), out _adPillText, 10f);
            var prt = _adPillButton.GetComponent<RectTransform>();
            prt.anchorMin = new Vector2(1f, 1f);
            prt.anchorMax = new Vector2(1f, 1f);
            prt.pivot = new Vector2(1f, 1f);
            prt.anchoredPosition = new Vector2(-8f, -8f);
            _adPillButton.onClick.AddListener(ToggleFeedbackOverlay);

            // In-card feedback overlay.
            _feedbackOverlay = new GameObject("FeedbackOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _feedbackOverlay.transform.SetParent(transform, false);
            var fbrt = _feedbackOverlay.GetComponent<RectTransform>();
            fbrt.anchorMin = Vector2.zero;
            fbrt.anchorMax = Vector2.one;
            fbrt.offsetMin = Vector2.zero;
            fbrt.offsetMax = Vector2.zero;
            AdsosUnityStyleBridge.ApplyRoundedImage(_feedbackOverlay.GetComponent<Image>(), new Color(0.059f, 0.09f, 0.165f, 0.94f), 12f);
            var row = new GameObject("Actions", typeof(RectTransform), typeof(HorizontalLayoutGroup));
            row.transform.SetParent(_feedbackOverlay.transform, false);
            var rrt = row.GetComponent<RectTransform>();
            rrt.anchorMin = Vector2.zero;
            rrt.anchorMax = Vector2.one;
            var rhlg = row.GetComponent<HorizontalLayoutGroup>();
            rhlg.spacing = 8f;
            rhlg.childAlignment = TextAnchor.MiddleCenter;
            rhlg.childControlWidth = false;
            rhlg.childControlHeight = false;
            Text t1, t2, t3;
            var muteBtn = AdsosUnityStyleBridge.CreatePillButton(row.transform, "MuteBtn", "Mute ad", new Color(1f, 1f, 1f, 0.14f), Color.white, 11, new Vector2(78f, 30f), out t1);
            muteBtn.onClick.AddListener(() => SubmitFeedback("not_interested", "mute"));
            var repBtn = AdsosUnityStyleBridge.CreatePillButton(row.transform, "ReportBtn", "Report", new Color(1f, 1f, 1f, 0.14f), Color.white, 11, new Vector2(72f, 30f), out t2);
            repBtn.onClick.AddListener(() => SubmitFeedback("misleading", "report"));
            var cancelBtn = AdsosUnityStyleBridge.CreatePillButton(row.transform, "CancelBtn", "Cancel", new Color(1f, 1f, 1f, 0.08f), Color.white, 11, new Vector2(68f, 30f), out t3);
            cancelBtn.onClick.AddListener(() => { if (_feedbackOverlay != null) _feedbackOverlay.SetActive(false); });
            _feedbackOverlay.SetActive(false);
        }

        public void LoadNative(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            if (client == null) return;
            if (_loadRoutine != null) StopCoroutine(_loadRoutine);
            _loadRoutine = StartCoroutine(LoadCoroutine(siteId, zoneId, publisherId, consent));
        }

        private IEnumerator LoadCoroutine(string siteId, string zoneId, string publisherId, ConsentData consent)
        {
            AdsosDecision filled = null;
            yield return client.RequestAd(siteId, zoneId, publisherId, consent, d => filled = d, () => filled = null, _ => filled = null);
            if (filled == null || filled.passback) yield break;
            BindDecision(filled);
            OnLoaded?.Invoke(filled);
        }

        public void BindDecision(AdsosDecision decision)
        {
            if (decision == null || decision.passback) return;
            var tokens = AdsosUnityStyleBridge.ResolveTokens(decision);
            if (autoCreateCommercialUI)
            {
                EnsureCommercialUI(string.Equals(tokens.Layout?.direction, "row", StringComparison.OrdinalIgnoreCase));
            }
            _decision = decision;
            _rendered = false;

            AdsosUnityStyleBridge.ApplyRoundedImage(_cardBackground, AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba), tokens.CornerRadiusPx);
            var adLbl = !string.IsNullOrEmpty(decision.compliance?.ad_label_text)
                ? decision.compliance.ad_label_text
                : AdsosCore.LocalizedComplianceLabel(locale, "ad");
            if (_adPillText != null) _adPillText.text = adLbl + " · ⓘ";
            if (_sponsorText != null)
            {
                _sponsorText.text = !string.IsNullOrEmpty(decision.sponsor) ? (adLbl + " · " + decision.sponsor) : adLbl;
                _sponsorText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.MutedTextRgba);
            }
            if (_titleText != null)
            {
                _titleText.text = !string.IsNullOrEmpty(decision.title) ? decision.title : "Featured Offer";
                _titleText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.TextRgba);
            }
            if (_bodyText != null)
            {
                bool hasBody = !string.IsNullOrEmpty(decision.body);
                _bodyText.gameObject.SetActive(hasBody);
                _bodyText.text = decision.body ?? "";
                _bodyText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.MutedTextRgba);
            }
            if (_promoText != null)
            {
                var promo = (decision.promoCode ?? "").Trim();
                _promoText.gameObject.SetActive(!string.IsNullOrEmpty(promo));
                _promoText.text = string.IsNullOrEmpty(promo) ? "" : ("Code: " + promo);
                _promoText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.AccentRgba);
            }
            if (_ctaImage != null) AdsosUnityStyleBridge.ApplyRoundedImage(_ctaImage, AdsosUnityStyleBridge.ToUnityColor(tokens.CtaBgRgba), 18f);
            if (_ctaLabel != null)
            {
                _ctaLabel.text = !string.IsNullOrEmpty(decision.cta) ? decision.cta : tokens.CtaLabel;
                _ctaLabel.color = AdsosUnityStyleBridge.ToUnityColor(tokens.CtaTextRgba);
            }
            if (_productsShelf != null && _productsContent != null)
            {
                for (int i = _productsContent.childCount - 1; i >= 0; i--) Destroy(_productsContent.GetChild(i).gameObject);
                var prods = decision.products;
                bool hasProds = prods != null && prods.Length > 0;
                _productsShelf.SetActive(hasProds);
                if (hasProds)
                {
                    int limit = Math.Min(6, prods.Length);
                    for (int i = 0; i < limit; i++)
                    {
                        var p = prods[i];
                        var itemGo = new GameObject("Product_" + i, typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(Button), typeof(VerticalLayoutGroup));
                        itemGo.transform.SetParent(_productsContent, false);
                        itemGo.GetComponent<RectTransform>().sizeDelta = new Vector2(124f, 74f);
                        AdsosUnityStyleBridge.ApplyRoundedImage(itemGo.GetComponent<Image>(), AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba), 8f);
                        var v = itemGo.GetComponent<VerticalLayoutGroup>();
                        v.padding = new RectOffset(6, 6, 5, 5);
                        v.spacing = 2f;
                        AdsosUnityStyleBridge.CreateLabel(itemGo.transform, "Title", !string.IsNullOrEmpty(p.title) ? p.title : p.skuId, 11, AdsosUnityStyleBridge.ToUnityColor(tokens.TextRgba), TextAnchor.UpperLeft, FontStyle.Bold);
                        Color priceCol = tokens.DarkMode ? new Color(0.576f, 0.773f, 0.992f, 1f) : new Color(0.114f, 0.306f, 0.847f, 1f);
                        Color discCol = tokens.DarkMode ? new Color(0.431f, 0.906f, 0.718f, 1f) : new Color(0.016f, 0.471f, 0.341f, 1f);
                        if (!string.IsNullOrEmpty(p.price))
                        {
                            AdsosUnityStyleBridge.CreateLabel(itemGo.transform, "Price", p.price, 11, priceCol, TextAnchor.MiddleLeft, FontStyle.Bold);
                        }
                        if (!string.IsNullOrEmpty(p.discountText))
                        {
                            AdsosUnityStyleBridge.CreateLabel(itemGo.transform, "Discount", p.discountText, 10, discCol, TextAnchor.MiddleLeft, FontStyle.Bold);
                        }
                        string skuUrl = AdsosCore.ResolveSafeLanding(p.landingUrl, decision.landingUrl);
                        itemGo.GetComponent<Button>().onClick.AddListener(() =>
                        {
                            OnCtaClicked(skuUrl);
                        });
                    }
                }
            }
            if (!string.IsNullOrEmpty(decision.imageUrl))
            {
                StartCoroutine(LoadMediaTextureCoroutine(decision.imageUrl));
            }
            else if (_mediaImage != null)
            {
                _mediaImage.gameObject.SetActive(false);
            }

            if (_impRoutine != null) StopCoroutine(_impRoutine);
            _impRoutine = StartCoroutine(EmitGatedImpressionCoroutine(decision));
        }

        private IEnumerator LoadMediaTextureCoroutine(string url)
        {
            using (var req = UnityWebRequestTexture.GetTexture(url))
            {
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success && _mediaImage != null)
                {
                    _mediaTexture = DownloadHandlerTexture.GetContent(req);
                    if (_mediaTexture != null)
                    {
                        _mediaImage.gameObject.SetActive(true);
                        _mediaImage.texture = _mediaTexture;
                        _mediaImage.color = Color.white;
                        var arf = _mediaImage.GetComponent<AspectRatioFitter>();
                        if (arf != null && _mediaTexture.height > 0) arf.aspectRatio = (float)_mediaTexture.width / (float)_mediaTexture.height;
                    }
                }
            }
        }

        private IEnumerator EmitGatedImpressionCoroutine(AdsosDecision decision)
        {
            var zc = AdsosUnityStyleBridge.ResolveZoneControls(decision);
            bool need1px = requireViewportPixelForImpression || (zc != null && zc.appNativeRequireViewport1px);
            if (need1px)
            {
                var wait = new WaitForSeconds(0.1f);
                while (_decision == decision && ComputeViewportRatioBps() <= 0) yield return wait;
                if (_decision != decision) yield break;
            }
            _rendered = true;
            _renderedAtRealtime = Time.realtimeSinceStartup;
            if (client != null) yield return client.TrackImpression(decision, true);
        }

        private int ComputeViewportRatioBps()
        {
            var rt = transform as RectTransform;
            if (rt == null) return 0;
            var corners = new Vector3[4];
            rt.GetWorldCorners(corners);
            return AdsosCore.ComputeRectVisibilityBps(corners[0].x, corners[0].y, corners[2].x, corners[2].y, Screen.width, Screen.height);
        }

        private void ToggleFeedbackOverlay()
        {
            if (_feedbackOverlay == null) return;
            _feedbackOverlay.SetActive(!_feedbackOverlay.activeSelf);
            if (_feedbackOverlay.activeSelf) _feedbackOverlay.transform.SetAsLastSibling();
        }

        private void SubmitFeedback(string reasonCode, string action)
        {
            if (_decision == null) return;
            var d = _decision;
            if (client != null) client.StartCoroutine(client.ReportAdFeedback(d, reasonCode, action, "", "", "", ""));
            OnReportFeedback?.Invoke(d, reasonCode, action);
            _decision = null;
            gameObject.SetActive(false);
            OnClosed?.Invoke();
        }

        public void OnCtaClicked()
        {
            OnCtaClicked(null);
        }

        public void OnCtaClicked(string overrideTargetUrl)
        {
            if (_decision == null || client == null) return;
            long elapsedMs = _renderedAtRealtime > 0f ? (long)Mathf.Max(0f, (Time.realtimeSinceStartup - _renderedAtRealtime) * 1000f) : 0L;
            var plan = client.ResolveDualTrackClick(_decision);
            string safeOverride = !string.IsNullOrEmpty(overrideTargetUrl) ? AdsosCore.ResolveSafeLanding(overrideTargetUrl, null) : "";
            var target = !string.IsNullOrEmpty(safeOverride)
                ? safeOverride
                : (plan != null ? plan.url : AdsosCore.ResolveSafeLanding(_decision.deepLinkUrl, _decision.landingUrl));
            bool bypassesRedirect = !string.IsNullOrEmpty(safeOverride) && plan != null && !plan.shouldPostAsyncClick;
            if (plan == null || plan.shouldPostAsyncClick || bypassesRedirect) client.StartCoroutine(client.TrackClick(_decision, elapsedMs, 10000));
            if (!string.IsNullOrEmpty(target))
            {
                Application.OpenURL(target);
                OnClicked?.Invoke(target);
            }
        }

        private void OnDestroy()
        {
            if (_mediaTexture != null)
            {
                Destroy(_mediaTexture);
                _mediaTexture = null;
            }
            if (_decision != null && !_rendered && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_decision, "native_view_destroyed"));
            }
        }
    }
}
