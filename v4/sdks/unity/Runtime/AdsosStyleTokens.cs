using System;
using System.Collections.Generic;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.UI;

namespace Adsos.Sdk
{
    /// <summary>
    /// Unity UGUI style &amp; visual helper bridging engine-free `AdsosStyleTokens` to `UnityEngine.Color`,
    /// procedural 9-slice rounded-corner sprites, responsive `CanvasScaler`, `Screen.safeArea`, and UGUI controls.
    /// </summary>
    public static class AdsosUnityStyleBridge
    {
        private static readonly Dictionary<int, Sprite> RoundedSpriteCache = new Dictionary<int, Sprite>();

        public static Color ToUnityColor(AdsosColorRgba c)
        {
            return new Color(c.R, c.G, c.B, c.A);
        }

        /// <summary>
        /// Generates (and caches) a crisp procedural 9-slice rounded-rectangle Sprite so Unity UGUI cards,
        /// pills, and CTA buttons honor `AdsosStyleTokens.CornerRadiusPx` instead of sharp 90-degree boxes.
        /// </summary>
        public static Sprite CreateRoundedRectSprite(float radiusPx, int size = 64)
        {
            int clampedR = Mathf.Clamp(Mathf.RoundToInt(radiusPx), 0, size / 2 - 2);
            if (clampedR <= 0) return null;
            if (RoundedSpriteCache.TryGetValue(clampedR, out var cached) && cached != null)
            {
                return cached;
            }
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false);
            tex.wrapMode = TextureWrapMode.Clamp;
            tex.filterMode = FilterMode.Bilinear;
            var pixels = new Color32[size * size];
            float r = clampedR;
            for (int y = 0; y < size; y++)
            {
                for (int x = 0; x < size; x++)
                {
                    float dx = 0f;
                    float dy = 0f;
                    if (x < r) dx = r - x - 0.5f;
                    else if (x >= size - r) dx = x - (size - r) + 0.5f;
                    if (y < r) dy = r - y - 0.5f;
                    else if (y >= size - r) dy = y - (size - r) + 0.5f;
                    float dist = Mathf.Sqrt(dx * dx + dy * dy);
                    float alpha = Mathf.Clamp01(r - dist + 0.5f);
                    byte aByte = (byte)Mathf.RoundToInt(alpha * 255f);
                    pixels[y * size + x] = new Color32(255, 255, 255, aByte);
                }
            }
            tex.SetPixels32(pixels);
            tex.Apply(false, false);
            int border = clampedR + 1;
            var sp = Sprite.Create(tex, new Rect(0, 0, size, size), new Vector2(0.5f, 0.5f), 100f, 0, SpriteMeshType.FullRect, new Vector4(border, border, border, border));
            RoundedSpriteCache[clampedR] = sp;
            return sp;
        }

        public static void ApplyRoundedImage(Image img, Color color, float radiusPx)
        {
            if (img == null) return;
            img.color = color;
            var sp = CreateRoundedRectSprite(radiusPx);
            if (sp != null)
            {
                img.sprite = sp;
                img.type = Image.Type.Sliced;
            }
        }

        /// <summary>
        /// Ensures an enclosing Canvas uses DPI-aware `ScaleWithScreenSize` (390x844 reference) so ads
        /// never render microscopic on Retina/4K displays or overflow narrow mobile screens.
        /// </summary>
        public static void EnsureResponsiveCanvasScaler(Transform target)
        {
            if (target == null) return;
            var canvas = target.GetComponentInParent<Canvas>();
            if (canvas == null) return;
            var scaler = canvas.GetComponent<CanvasScaler>();
            if (scaler == null)
            {
                scaler = canvas.gameObject.AddComponent<CanvasScaler>();
            }
            if (scaler.uiScaleMode == CanvasScaler.ScaleMode.ConstantPixelSize)
            {
                scaler.uiScaleMode = CanvasScaler.ScaleMode.ScaleWithScreenSize;
                scaler.referenceResolution = new Vector2(390f, 844f);
                scaler.screenMatchMode = CanvasScaler.ScreenMatchMode.MatchWidthOrHeight;
                scaler.matchWidthOrHeight = 0.5f;
            }
        }

        /// <summary>
        /// Anchors a RectTransform within `Screen.safeArea` so notches and home indicators never clip controls.
        /// </summary>
        public static void ApplySafeArea(RectTransform rt)
        {
            if (rt == null || Screen.width <= 0 || Screen.height <= 0) return;
            var safe = Screen.safeArea;
            if (safe.width <= 0f || safe.height <= 0f) return;
            rt.anchorMin = new Vector2(safe.x / Screen.width, safe.y / Screen.height);
            rt.anchorMax = new Vector2((safe.x + safe.width) / Screen.width, (safe.y + safe.height) / Screen.height);
            rt.offsetMin = Vector2.zero;
            rt.offsetMax = Vector2.zero;
        }

        public static AdsosZoneControls ResolveZoneControls(AdsosDecision decision)
        {
            if (decision == null) return null;
            if (!string.IsNullOrWhiteSpace(decision.rawZoneControlsJson))
            {
                return AdsosZoneControls.ParseJson(decision.rawZoneControlsJson);
            }
            return decision.zoneControls;
        }

        public static AdsosRewardPolicy ResolveRewardPolicy(AdsosDecision decision)
        {
            if (decision == null) return null;
            if (!string.IsNullOrWhiteSpace(decision.rawRewardPolicyJson))
            {
                return AdsosRewardPolicy.ParseJson(decision.rawRewardPolicyJson);
            }
            return decision.rewardPolicy;
        }

        public static AdsosStyleTokens ResolveTokens(AdsosDecision decision, bool systemDark = false)
        {
            if (decision == null) return AdsosStyleTokens.Defaults(systemDark);
            AdsosStyleTokens baseTokens;
            if (!string.IsNullOrWhiteSpace(decision.rawStyleJson))
            {
                baseTokens = AdsosStyleTokens.ParseJson(decision.rawStyleJson, systemDark);
            }
            else if (decision.style != null)
            {
                baseTokens = AdsosStyleTokens.FromDescriptor(decision.style, systemDark);
            }
            else
            {
                baseTokens = AdsosStyleTokens.Defaults(systemDark);
            }
            return baseTokens.ApplyZoneControls(ResolveZoneControls(decision));
        }

        public static Font LoadDefaultFont()
        {
            try
            {
                var f = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
                if (f != null) return f;
            }
            catch (Exception) { }
            try
            {
                return Resources.GetBuiltinResource<Font>("Arial.ttf");
            }
            catch (Exception)
            {
                return null;
            }
        }

        public static Text CreateLabel(
            Transform parent,
            string name,
            string text,
            int fontSize,
            Color color,
            TextAnchor alignment = TextAnchor.MiddleLeft,
            FontStyle fontStyle = FontStyle.Normal)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(CanvasRenderer), typeof(Text));
            go.transform.SetParent(parent, false);
            var label = go.GetComponent<Text>();
            label.font = LoadDefaultFont();
            label.text = text ?? "";
            label.fontSize = fontSize;
            label.color = color;
            label.alignment = alignment;
            label.fontStyle = fontStyle;
            label.horizontalOverflow = HorizontalWrapMode.Wrap;
            label.verticalOverflow = VerticalWrapMode.Truncate;
            return label;
        }

        public static Button CreatePillButton(
            Transform parent,
            string name,
            string labelText,
            Color bgColor,
            Color textColor,
            int fontSize,
            Vector2 size,
            out Text createdLabel,
            float cornerRadius = 18f)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.sizeDelta = size;
            var img = go.GetComponent<Image>();
            ApplyRoundedImage(img, bgColor, Mathf.Min(cornerRadius, size.y * 0.5f));
            var btn = go.GetComponent<Button>();
            btn.targetGraphic = img;

            createdLabel = CreateLabel(go.transform, "Label", labelText, fontSize, textColor, TextAnchor.MiddleCenter, FontStyle.Bold);
            var lrt = createdLabel.rectTransform;
            lrt.anchorMin = Vector2.zero;
            lrt.anchorMax = Vector2.one;
            lrt.offsetMin = new Vector2(6f, 2f);
            lrt.offsetMax = new Vector2(-6f, -2f);
            return btn;
        }
    }
}
