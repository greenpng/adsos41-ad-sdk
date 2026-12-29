using System;
using System.Collections;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.UI;
using UnityEngine.Video;

namespace Adsos.Sdk
{
    /// <summary>
    /// AdsOS 4.1 Unity commercial full-screen Rewarded Ad component.
    /// Renders a translucent stage with a dynamic top-left reward capsule ("Watch Xs for Reward" ->
    /// golden "Reward Unlocked ✓"), 44x44 circular mute toggle & close controls, branded post-play End-Card,
    /// and strict single-fire `OnUserEarnedReward`.
    /// </summary>
    public sealed class AdsosRewardedAd : MonoBehaviour
    {
        public AdsosClient client;
        public string locale = "en";
        public bool autoCreateCommercialUI = true;

        public event Action<AdsosDecision> OnLoaded;
        public event Action OnShown;
        public event Action<AdsosRewardItem> OnUserEarnedReward;
        public event Action<string> OnRewardRejected;
        public event Action<string> OnClicked;
        public event Action OnDismissed;
        public event Action<string> OnError;

        private AdsosDecision _decision;
        private AdsosRewardState _rewardState;
        private bool _rendered;
        private bool _isShowing;
        private float _shownAtRealtime;
        private Coroutine _tickRoutine;

        private GameObject _overlayRoot;
        private GameObject _feedbackOverlay;
        private Image _stageImage;
        private RawImage _mediaStageImage;
        private VideoPlayer _videoPlayer;
        private RenderTexture _videoRenderTexture;
        private Texture2D _heroTexture;
        private Image _capsuleImage;
        private Text _capsuleText;
        private Button _adPillButton;
        private Text _adPillText;
        private Image _progressFill;
        private Button _muteButton;
        private Text _muteLabel;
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
        public bool IsMuted => _rewardState != null && _rewardState.IsMuted;
        public bool HasEarnedReward => _rewardState != null && _rewardState.HasEarnedReward;
        public string CapsuleText => _rewardState != null ? _rewardState.CapsuleText : "";

        public void EnsureCommercialUI()
        {
            if (_overlayRoot != null) return;
            AdsosUnityStyleBridge.EnsureResponsiveCanvasScaler(transform);

            _overlayRoot = new GameObject("AdsosRewardedOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _overlayRoot.transform.SetParent(transform, false);
            var rootRt = _overlayRoot.GetComponent<RectTransform>();
            rootRt.anchorMin = Vector2.zero;
            rootRt.anchorMax = Vector2.one;
            rootRt.offsetMin = Vector2.zero;
            rootRt.offsetMax = Vector2.zero;
            _overlayRoot.GetComponent<Image>().color = new Color(0.008f, 0.024f, 0.09f, 0.90f);

            var safeGo = new GameObject("SafeAreaContainer", typeof(RectTransform));
            safeGo.transform.SetParent(_overlayRoot.transform, false);
            AdsosUnityStyleBridge.ApplySafeArea(safeGo.GetComponent<RectTransform>());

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

            var stageGo = new GameObject("RewardedStage", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(RectMask2D));
            stageGo.transform.SetParent(scrollGo.transform, false);
            var stageRt = stageGo.GetComponent<RectTransform>();
            stageRt.anchorMin = new Vector2(0.5f, 0.5f);
            stageRt.anchorMax = new Vector2(0.5f, 0.5f);
            stageRt.pivot = new Vector2(0.5f, 0.5f);
            stageRt.sizeDelta = new Vector2(348f, 496f);
            stageScroll.content = stageRt;
            _stageImage = stageGo.GetComponent<Image>();
            AdsosUnityStyleBridge.ApplyRoundedImage(_stageImage, new Color(0.059f, 0.09f, 0.165f, 1f), 16f);

            // Real VideoPlayer / RawImage visual stage inside dedicated MediaViewport (prevents FitInParent overriding StageCard!).
            var mediaViewportGo = new GameObject("MediaViewport", typeof(RectTransform), typeof(RectMask2D));
            mediaViewportGo.transform.SetParent(stageGo.transform, false);
            var mvRt = mediaViewportGo.GetComponent<RectTransform>();
            mvRt.anchorMin = new Vector2(0f, 1f);
            mvRt.anchorMax = new Vector2(1f, 1f);
            mvRt.pivot = new Vector2(0.5f, 1f);
            mvRt.anchoredPosition = Vector2.zero;
            mvRt.sizeDelta = new Vector2(0f, 220f);

            var mediaGo = new GameObject("RewardedMediaStage", typeof(RectTransform), typeof(CanvasRenderer), typeof(RawImage), typeof(AspectRatioFitter), typeof(VideoPlayer));
            mediaGo.transform.SetParent(mediaViewportGo.transform, false);
            var mediaRt = mediaGo.GetComponent<RectTransform>();
            mediaRt.anchorMin = Vector2.zero;
            mediaRt.anchorMax = Vector2.one;
            mediaRt.offsetMin = Vector2.zero;
            mediaRt.offsetMax = Vector2.zero;
            _mediaStageImage = mediaGo.GetComponent<RawImage>();
            _mediaStageImage.color = new Color(0.059f, 0.09f, 0.165f, 1f);
            mediaGo.GetComponent<AspectRatioFitter>().aspectMode = AspectRatioFitter.AspectMode.FitInParent;
            _videoPlayer = mediaGo.GetComponent<VideoPlayer>();
            _videoPlayer.playOnAwake = false;
            _videoPlayer.renderMode = VideoRenderMode.RenderTexture;
            _videoPlayer.audioOutputMode = VideoAudioOutputMode.Direct;
            _videoPlayer.errorReceived += (vp, msg) => OnMediaError(false);

            // Top-left dynamic reward capsule ("Watch Xs for Reward" -> emerald "Reward Unlocked ✓").
            var capGo = new GameObject("RewardCapsule", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            capGo.transform.SetParent(stageGo.transform, false);
            var capRt = capGo.GetComponent<RectTransform>();
            capRt.anchorMin = new Vector2(0f, 1f);
            capRt.anchorMax = new Vector2(0f, 1f);
            capRt.pivot = new Vector2(0f, 1f);
            capRt.anchoredPosition = new Vector2(12f, -12f);
            capRt.sizeDelta = new Vector2(182f, 28f);
            _capsuleImage = capGo.GetComponent<Image>();
            AdsosUnityStyleBridge.ApplyRoundedImage(_capsuleImage, new Color(0.059f, 0.09f, 0.165f, 0.85f), 14f);
            _capsuleText = AdsosUnityStyleBridge.CreateLabel(capGo.transform, "Label", "Watch 15s for Reward", 11, Color.white, TextAnchor.MiddleCenter, FontStyle.Bold);
            _capsuleText.rectTransform.anchorMin = Vector2.zero;
            _capsuleText.rectTransform.anchorMax = Vector2.one;
            _capsuleText.rectTransform.offsetMin = new Vector2(8f, 2f);
            _capsuleText.rectTransform.offsetMax = new Vector2(-8f, -2f);

            // Interactive AdChoices pill ("Ad · ⓘ").
            _adPillButton = AdsosUnityStyleBridge.CreatePillButton(
                stageGo.transform, "AdChoicesPill", "Ad · ⓘ", new Color(0.059f, 0.09f, 0.165f, 0.78f),
                Color.white, 10, new Vector2(68f, 22f), out _adPillText, 11f);
            var adPillRt = _adPillButton.GetComponent<RectTransform>();
            adPillRt.anchorMin = new Vector2(0f, 1f);
            adPillRt.anchorMax = new Vector2(0f, 1f);
            adPillRt.pivot = new Vector2(0f, 1f);
            adPillRt.anchoredPosition = new Vector2(12f, -190f);
            _adPillButton.onClick.AddListener(ToggleFeedbackOverlay);

            // Top-right 44x44 mute & close buttons.
            _closeButton = AdsosUnityStyleBridge.CreatePillButton(
                stageGo.transform, "CloseButton", "×", new Color(0.059f, 0.09f, 0.165f, 0.82f),
                Color.white, 16, new Vector2(44f, 44f), out _closeLabel, 22f);
            var crt = _closeButton.GetComponent<RectTransform>();
            crt.anchorMin = new Vector2(1f, 1f);
            crt.anchorMax = new Vector2(1f, 1f);
            crt.pivot = new Vector2(1f, 1f);
            crt.anchoredPosition = new Vector2(-10f, -10f);
            _closeButton.onClick.AddListener(Dismiss);

            _muteButton = AdsosUnityStyleBridge.CreatePillButton(
                stageGo.transform, "MuteButton", "Audio", new Color(0.059f, 0.09f, 0.165f, 0.82f),
                Color.white, 10, new Vector2(44f, 44f), out _muteLabel, 22f);
            var mrt = _muteButton.GetComponent<RectTransform>();
            mrt.anchorMin = new Vector2(1f, 1f);
            mrt.anchorMax = new Vector2(1f, 1f);
            mrt.pivot = new Vector2(1f, 1f);
            mrt.anchoredPosition = new Vector2(-60f, -10f);
            _muteButton.onClick.AddListener(ToggleMute);

            // Progress track bar across stage midpoint.
            var trackGo = new GameObject("ProgressTrack", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            trackGo.transform.SetParent(stageGo.transform, false);
            var trackRt = trackGo.GetComponent<RectTransform>();
            trackRt.anchorMin = new Vector2(0f, 1f);
            trackRt.anchorMax = new Vector2(1f, 1f);
            trackRt.pivot = new Vector2(0.5f, 1f);
            trackRt.anchoredPosition = new Vector2(0f, -220f);
            trackRt.sizeDelta = new Vector2(0f, 4f);
            trackGo.GetComponent<Image>().color = new Color(1f, 1f, 1f, 0.18f);

            var fillGo = new GameObject("ProgressFill", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            fillGo.transform.SetParent(trackGo.transform, false);
            var fillRt = fillGo.GetComponent<RectTransform>();
            fillRt.anchorMin = new Vector2(0f, 0f);
            fillRt.anchorMax = new Vector2(0f, 1f);
            fillRt.offsetMin = Vector2.zero;
            fillRt.offsetMax = Vector2.zero;
            _progressFill = fillGo.GetComponent<Image>();
            _progressFill.color = new Color(0.016f, 0.471f, 0.341f, 1f);

            // End-card sponsor / title / body / CTA.
            _sponsorText = AdsosUnityStyleBridge.CreateLabel(stageGo.transform, "Sponsor", "SPONSORED", 11, new Color(0.58f, 0.639f, 0.722f, 1f), TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_sponsorText.rectTransform, new Vector2(18f, -240f), new Vector2(312f, 18f));

            _titleText = AdsosUnityStyleBridge.CreateLabel(stageGo.transform, "Title", "Rewarded Sponsor", 18, Color.white, TextAnchor.UpperLeft, FontStyle.Bold);
            PositionRect(_titleText.rectTransform, new Vector2(18f, -264f), new Vector2(312f, 52f));

            _bodyText = AdsosUnityStyleBridge.CreateLabel(stageGo.transform, "Body", "Watch to unlock your reward.", 13, new Color(0.796f, 0.835f, 0.882f, 1f), TextAnchor.UpperLeft, FontStyle.Normal);
            PositionRect(_bodyText.rectTransform, new Vector2(18f, -320f), new Vector2(312f, 64f));

            _promoText = AdsosUnityStyleBridge.CreateLabel(stageGo.transform, "PromoCode", "", 11, new Color(0.145f, 0.388f, 0.922f, 1f), TextAnchor.MiddleLeft, FontStyle.Bold);
            PositionRect(_promoText.rectTransform, new Vector2(18f, -392f), new Vector2(312f, 22f));
            _promoText.gameObject.SetActive(false);

            _ctaButton = AdsosUnityStyleBridge.CreatePillButton(
                stageGo.transform, "CtaButton", "Install Now", new Color(0.145f, 0.388f, 0.922f, 1f),
                Color.white, 15, new Vector2(312f, 44f), out _ctaLabel, 22f);
            _ctaImage = _ctaButton.GetComponent<Image>();
            var ctaRt = _ctaButton.GetComponent<RectTransform>();
            ctaRt.anchorMin = new Vector2(0.5f, 0f);
            ctaRt.anchorMax = new Vector2(0.5f, 0f);
            ctaRt.pivot = new Vector2(0.5f, 0f);
            ctaRt.anchoredPosition = new Vector2(0f, 18f);
            _ctaButton.onClick.AddListener(OnCtaClicked);

            _feedbackOverlay = new GameObject("FeedbackOverlay", typeof(RectTransform), typeof(CanvasRenderer), typeof(Image));
            _feedbackOverlay.transform.SetParent(stageGo.transform, false);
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

        public void LoadAndShow(string siteId, string zoneId, string publisherId, ConsentData consent, int durationSeconds = 15, AdsosRewardItem rewardItem = null)
        {
            if (client == null) return;
            StartCoroutine(LoadAndShowCoroutine(siteId, zoneId, publisherId, consent, durationSeconds, rewardItem));
        }

        private IEnumerator LoadAndShowCoroutine(string siteId, string zoneId, string publisherId, ConsentData consent, int durationSeconds, AdsosRewardItem rewardItem)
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
            ShowDecision(filled, durationSeconds, rewardItem);
        }

        public void ShowDecision(AdsosDecision decision, int durationSeconds = 15, AdsosRewardItem rewardItem = null)
        {
            if (decision == null || decision.passback) return;
            if (autoCreateCommercialUI) EnsureCommercialUI();

            _decision = decision;
            _rendered = false;
            var tokens = AdsosUnityStyleBridge.ResolveTokens(decision, systemDark: true);
            var zc = AdsosUnityStyleBridge.ResolveZoneControls(decision);
            var rp = AdsosUnityStyleBridge.ResolveRewardPolicy(decision);
            bool startMuted = zc != null && zc.hasVideoStartMuted && zc.videoStartMuted;
            if (rewardItem != null)
            {
                _rewardState = new AdsosRewardState(durationSeconds, rewardItem, startMuted, useExactRewardLabel: rp != null);
            }
            else
            {
                _rewardState = AdsosRewardState.FromPolicy(durationSeconds, rp, startMuted);
            }

            if (_stageImage != null) AdsosUnityStyleBridge.ApplyRoundedImage(_stageImage, AdsosUnityStyleBridge.ToUnityColor(tokens.BgRgba), Mathf.Max(12f, tokens.CornerRadiusPx));
            if (_adPillText != null)
            {
                var adLbl = !string.IsNullOrEmpty(decision.compliance?.ad_label_text)
                    ? decision.compliance.ad_label_text
                    : AdsosCore.LocalizedComplianceLabel(locale, "ad");
                _adPillText.text = adLbl + " · ⓘ";
            }
            if (_videoPlayer != null && !string.IsNullOrEmpty(decision.videoUrl))
            {
                if (_videoRenderTexture == null)
                {
                    _videoRenderTexture = new RenderTexture(640, 360, 0);
                }
                _videoPlayer.url = decision.videoUrl;
                _videoPlayer.targetTexture = _videoRenderTexture;
                if (_mediaStageImage != null)
                {
                    _mediaStageImage.texture = _videoRenderTexture;
                    _mediaStageImage.color = Color.white;
                }
                _videoPlayer.SetDirectAudioMute(0, startMuted);
                _videoPlayer.Play();
            }
            else if (!string.IsNullOrEmpty(decision.imageUrl))
            {
                StartCoroutine(LoadRewardedImageCoroutine(decision.imageUrl));
            }
            if (_sponsorText != null)
            {
                _sponsorText.text = !string.IsNullOrEmpty(decision.sponsor) ? decision.sponsor.ToUpperInvariant() : "SPONSORED";
                _sponsorText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.MutedTextRgba);
            }
            if (_titleText != null)
            {
                _titleText.text = !string.IsNullOrEmpty(decision.title) ? decision.title : "Rewarded Video";
                _titleText.color = AdsosUnityStyleBridge.ToUnityColor(tokens.TextRgba);
            }
            if (_bodyText != null)
            {
                _bodyText.text = !string.IsNullOrEmpty(decision.body) ? decision.body : "Watch through to unlock your reward.";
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

            RefreshRewardUI();
            if (_overlayRoot != null)
            {
                _overlayRoot.SetActive(true);
                _overlayRoot.transform.SetAsLastSibling();
            }

            _isShowing = true;
            _rendered = true;
            _rejectedDispatched = false;
            _shownAtRealtime = Time.realtimeSinceStartup;
            if (client != null)
            {
                client.StartCoroutine(client.TrackImpression(decision, true));
            }
            OnShown?.Invoke();

            if (_tickRoutine != null) StopCoroutine(_tickRoutine);
            _tickRoutine = StartCoroutine(RewardTickCoroutine());
        }

        private bool _rejectedDispatched;

        private IEnumerator RewardTickCoroutine()
        {
            var wait = new WaitForSeconds(1f);
            while (_isShowing && _rewardState != null && _rewardState.Phase == AdsosRewardLifecycleState.Watching)
            {
                yield return wait;
                if (!_isShowing || _rewardState == null) break;
                if (_rewardState.RemainingSeconds <= 1 && _rewardState.IsForeground && !_rewardState.MediaFailed)
                {
                    if (client != null && _decision != null)
                    {
                        if (!_rewardState.BeginVerification()) break;
                        string activeReqId = _decision.requestId;
                        RefreshRewardUI();
                        bool verified = false;
                        string status = "";
                        yield return client.TrackRewardComplete(_decision, (ok, st) => { verified = ok; status = st; });
                        if (!_isShowing || _rewardState == null || _rewardState.MediaFailed || _decision == null || _decision.requestId != activeReqId)
                        {
                            break;
                        }
                        bool granted = _rewardState.CompleteVerification(verified);
                        RefreshRewardUI();
                        if (granted)
                        {
                            OnUserEarnedReward?.Invoke(_rewardState.RewardItem);
                        }
                        else if (!_rejectedDispatched)
                        {
                            _rejectedDispatched = true;
                            OnRewardRejected?.Invoke(string.IsNullOrEmpty(status) ? "server_rejected" : status);
                        }
                        break;
                    }
                }
                bool justUnlocked = _rewardState.TickSecond();
                RefreshRewardUI();
                if (justUnlocked)
                {
                    OnUserEarnedReward?.Invoke(_rewardState.RewardItem);
                }
            }
            _tickRoutine = null;
        }

        private void OnApplicationPause(bool paused)
        {
            _rewardState?.SetForeground(!paused);
        }

        public void OnMediaError(bool posterOnly = false)
        {
            if (_rewardState == null) return;
            if (_rewardState.HasEarnedReward) return;
            _rewardState.MarkMediaError(posterOnly);
            RefreshRewardUI();
            if (!_rejectedDispatched)
            {
                _rejectedDispatched = true;
                OnRewardRejected?.Invoke(posterOnly ? "poster_only" : "media_error");
            }
        }

        private IEnumerator LoadRewardedImageCoroutine(string url)
        {
            using (var req = UnityWebRequestTexture.GetTexture(url))
            {
                yield return req.SendWebRequest();
                if (req.result == UnityWebRequest.Result.Success && _mediaStageImage != null)
                {
                    _heroTexture = DownloadHandlerTexture.GetContent(req);
                    if (_heroTexture != null)
                    {
                        _mediaStageImage.texture = _heroTexture;
                        _mediaStageImage.color = Color.white;
                        var arf = _mediaStageImage.GetComponent<AspectRatioFitter>();
                        if (arf != null && _heroTexture.height > 0)
                        {
                            arf.aspectRatio = (float)_heroTexture.width / (float)_heroTexture.height;
                        }
                    }
                }
                else
                {
                    OnMediaError(false);
                }
            }
        }

        public void ToggleMute()
        {
            if (_rewardState == null) return;
            _rewardState.ToggleMute();
            if (_videoPlayer != null)
            {
                _videoPlayer.SetDirectAudioMute(0, _rewardState.IsMuted);
            }
            RefreshRewardUI();
        }

        private void RefreshRewardUI()
        {
            if (_rewardState == null) return;
            if (_capsuleText != null) _capsuleText.text = _rewardState.CapsuleText;
            if (_capsuleImage != null)
            {
                Color capCol = _rewardState.Phase == AdsosRewardLifecycleState.Rejected
                    ? new Color(0.863f, 0.149f, 0.149f, 0.96f)
                    : (_rewardState.IsUnlocked
                        ? new Color(0.016f, 0.471f, 0.341f, 0.96f)
                        : new Color(0.059f, 0.09f, 0.165f, 0.85f));
                AdsosUnityStyleBridge.ApplyRoundedImage(_capsuleImage, capCol, 14f);
            }
            if (_capsuleText != null)
            {
                _capsuleText.color = Color.white;
            }
            if (_muteLabel != null)
            {
                _muteLabel.text = _rewardState.IsMuted ? "Muted" : "Audio";
            }
            if (_progressFill != null)
            {
                var rt = _progressFill.rectTransform;
                rt.anchorMax = new Vector2(_rewardState.ProgressFraction, 1f);
            }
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
            if (_tickRoutine != null)
            {
                StopCoroutine(_tickRoutine);
                _tickRoutine = null;
            }
            if (_videoPlayer != null) _videoPlayer.Stop();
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
            if (_tickRoutine != null) StopCoroutine(_tickRoutine);
            if (_videoPlayer != null) _videoPlayer.Stop();
            if (_videoRenderTexture != null)
            {
                _videoRenderTexture.Release();
                Destroy(_videoRenderTexture);
                _videoRenderTexture = null;
            }
            if (_mediaStageImage != null && _mediaStageImage.texture is Texture2D tex2d)
            {
                _mediaStageImage.texture = null;
                Destroy(tex2d);
            }
            if (_decision != null && !_rendered && client != null)
            {
                client.StartCoroutine(client.ReleaseOnNoRender(_decision, "view_destroyed"));
            }
        }
    }
}
