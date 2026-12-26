using System;
using Adsos.Sdk.Core;
using UnityEngine;
using UnityEngine.UI;

namespace Adsos.Sdk
{
    /// <summary>
    /// Unity UGUI style & visual helper bridging engine-free `AdsosStyleTokens` to `UnityEngine.Color` and UGUI controls.
    /// </summary>
    public static class AdsosUnityStyleBridge
    {
        public static Color ToUnityColor(AdsosColorRgba c)
        {
            return new Color(c.R, c.G, c.B, c.A);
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
            out Text createdLabel)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(CanvasRenderer), typeof(Image), typeof(Button));
            go.transform.SetParent(parent, false);
            var rt = go.GetComponent<RectTransform>();
            rt.sizeDelta = size;
            var img = go.GetComponent<Image>();
            img.color = bgColor;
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
