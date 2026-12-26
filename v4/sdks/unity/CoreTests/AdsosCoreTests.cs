using System.Text.Json;
using Adsos.Sdk.Core;
using Xunit;

namespace Adsos.Sdk.Core.Tests
{
    public sealed class AdsosCoreTests
    {
        [Fact]
        public void BuildConsentJson_IncludesGppSidGpcAndPurposeConsents()
        {
            var json = AdsosCore.BuildConsentJson(new ConsentData
            {
                region = "GPP",
                tcf = "CPxx",
                gpp = "DBABLA~BVVV",
                gppSid = "2,7",
                ccpa = "1YNN",
                gpc = true,
                purposeConsents = new[] { "1", "2", "7" },
                withdrawn = false,
                denied = true,
            });
            using var doc = JsonDocument.Parse(json);
            var root = doc.RootElement;
            Assert.Equal("GPP", root.GetProperty("region").GetString());
            Assert.Equal("CPxx", root.GetProperty("tcf").GetString());
            Assert.Equal("DBABLA~BVVV", root.GetProperty("gpp").GetString());
            Assert.Equal("2,7", root.GetProperty("gppSid").GetString());
            Assert.Equal("1YNN", root.GetProperty("ccpa").GetString());
            Assert.True(root.GetProperty("gpc").GetBoolean());
            Assert.Equal(3, root.GetProperty("purposeConsents").GetArrayLength());
            Assert.False(root.GetProperty("withdrawn").GetBoolean());
            Assert.True(root.GetProperty("denied").GetBoolean());

            using var nullDoc = JsonDocument.Parse(AdsosCore.BuildConsentJson(null));
            Assert.Equal("NONE", nullDoc.RootElement.GetProperty("region").GetString());
        }

        [Fact]
        public void BuildRequestBody_ProducesValidProtocolPayload()
        {
            var reqJson = AdsosCore.BuildRequestBody(
                "unity_1_abcd", "site_1", "zone_1", "pub_1",
                "mobile", "en", 1080, 1920, "US",
                new ConsentData { region = "GDPR", tcf = "CP1", purposeConsents = new[] { "1" } },
                new[] { "gaming", "rpg" }, "usr_1");

            using var doc = JsonDocument.Parse(reqJson);
            var root = doc.RootElement;
            Assert.Equal("unity_1_abcd", root.GetProperty("requestId").GetString());
            Assert.False(root.TryGetProperty("brand_id", out _));
            Assert.Equal("site_1", root.GetProperty("siteId").GetString());
            Assert.Equal("zone_1", root.GetProperty("zoneId").GetString());
            Assert.Equal("pub_1", root.GetProperty("publisherId").GetString());
            Assert.Equal("usr_1", root.GetProperty("userKey").GetString());
            Assert.Equal("unity", root.GetProperty("device").GetProperty("os").GetString());
            Assert.Equal(1080, root.GetProperty("device").GetProperty("width").GetInt32());
            Assert.Equal(1920, root.GetProperty("device").GetProperty("height").GetInt32());
            Assert.Equal("US", root.GetProperty("geo").GetProperty("country").GetString());
            Assert.Equal(2, root.GetProperty("keywords").GetArrayLength());
        }

        [Fact]
        public void NewRequestId_UsesPrefixAndGeneratesUniqueIds()
        {
            var id1 = AdsosCore.NewRequestId();
            var id2 = AdsosCore.NewRequestId("custom");
            Assert.StartsWith("unity_", id1);
            Assert.StartsWith("custom_", id2);
            Assert.NotEqual(id1, id2);
        }

        [Fact]
        public void ParseProof_ExtractsSignedTrackerParams()
        {
            var p = AdsosCore.ParseProof("https://ads.example/v1/imp?rid=req%5F1&exp=1999999999&sig=sig%2Bval#frag");
            Assert.Equal("req_1", p.rid);
            Assert.Equal("1999999999", p.exp);
            Assert.Equal("sig+val", p.sig);

            var empty = AdsosCore.ParseProof("");
            Assert.Equal("", empty.rid);
        }

        [Fact]
        public void BatchAndReleaseBodies_ProduceValidWireJson()
        {
            var proof = new TrackerProof { rid = "r1", exp = "999", sig = "s1" };

            using var impDoc = JsonDocument.Parse(AdsosCore.BuildImpressionBatchBody(proof, true));
            var impEv = impDoc.RootElement.GetProperty("events")[0];
            Assert.Equal("r1", impEv.GetProperty("request_id").GetString());
            Assert.Equal("impression", impEv.GetProperty("event_type").GetString());
            Assert.True(impEv.GetProperty("rendered").GetBoolean());

            using var viewDoc = JsonDocument.Parse(AdsosCore.BuildViewabilityBatchBody(proof, 7500, 1100, true));
            var viewEv = viewDoc.RootElement.GetProperty("events")[0];
            Assert.Equal("viewability", viewEv.GetProperty("event_type").GetString());
            Assert.Equal(7500, viewEv.GetProperty("visible_ratio_bps").GetInt32());
            Assert.Equal(1100, viewEv.GetProperty("continuous_visible_ms").GetInt64());
            Assert.True(viewEv.GetProperty("page_visible").GetBoolean());
            Assert.False(viewEv.GetProperty("occluded").GetBoolean());

            using var relDoc = JsonDocument.Parse(AdsosCore.BuildReleaseBody(proof, "asset_load_error"));
            Assert.Equal("r1", relDoc.RootElement.GetProperty("request_id").GetString());
            Assert.Equal("asset_load_error", relDoc.RootElement.GetProperty("reason").GetString());

            using var clkDoc = JsonDocument.Parse(AdsosCore.BuildClickBatchBody(proof, 420, 8000, true));
            var clkEv = clkDoc.RootElement.GetProperty("events")[0];
            Assert.Equal("click", clkEv.GetProperty("event_type").GetString());
            Assert.Equal(420, clkEv.GetProperty("time_to_click_ms").GetInt64());

            using var fbDoc = JsonDocument.Parse(AdsosCore.BuildAdFeedbackBody("", "r1", "c1", "cr1", "misleading", "report"));
            Assert.False(fbDoc.RootElement.TryGetProperty("brand_id", out _));
            Assert.Equal("misleading", fbDoc.RootElement.GetProperty("reason_code").GetString());

            using var cmpDoc = JsonDocument.Parse(AdsosCore.BuildCmpReceiptBody("br_1", "s1", "tcf_v2", "GDPR", true));
            Assert.Equal("br_1", cmpDoc.RootElement.GetProperty("brand_id").GetString());
            Assert.True(cmpDoc.RootElement.GetProperty("gdpr_applies").GetBoolean());

            Assert.Equal("<div>ok</div>", AdsosCore.SanitizePassbackHtml("<script>alert(1)</script><div onclick=\"evil()\">ok</div>"));
        }

        [Fact]
        public void BuildVastAndVmapUrls_FormatCorrectly()
        {
            Assert.Equal(
                "https://ads.example/v1/vast?site=s%201&zone=z1&placement=rewarded",
                AdsosCore.BuildVastUrl("https://ads.example/", "s 1", "z1", "rewarded"));
            Assert.Equal(
                "https://ads.example/v1/vmap?site=s1&zone=z1",
                AdsosCore.BuildVmapUrl("https://ads.example/", "s1", "z1"));
        }

        [Fact]
        public void ComputeRectVisibilityBps_CalculatesIntersection()
        {
            Assert.Equal(10000, AdsosCore.ComputeRectVisibilityBps(0, 0, 320, 50, 375, 812));
            Assert.Equal(5000, AdsosCore.ComputeRectVisibilityBps(215, 0, 535, 50, 375, 812));
            Assert.Equal(0, AdsosCore.ComputeRectVisibilityBps(400, 0, 720, 50, 375, 812));
            Assert.Equal(0, AdsosCore.ComputeRectVisibilityBps(0, 0, 0, 50, 375, 812));
        }

        [Fact]
        public void ResolveSafeLanding_AndJsonEscape_WorkFailClosed()
        {
            Assert.Equal(
                "https://safe.example/ok",
                AdsosCore.ResolveSafeLanding("javascript:alert(1)", "https://safe.example/ok"));
            Assert.Null(AdsosCore.ResolveSafeLanding("vbscript:x", "data:text/html,xss"));
            Assert.Null(AdsosCore.ResolveSafeLanding("//evil.example", ""));
            Assert.Equal("myapp://promo", AdsosCore.ResolveSafeLanding("myapp://promo", "https://safe.example"));

            var escaped = AdsosCore.JsonEscape("a\"b\\c\nd\re\tf\u0001");
            Assert.Equal("a\\\"b\\\\c\\nd\\re\\tf\\u0001", escaped);
            Assert.Equal("", AdsosCore.JsonEscape(null));
        }

        [Fact]
        public void StyleTokens_ParseJson_NormalizesHex_AndRejectsCssInjection()
        {
            const string responsePayload = "{\"ok\":true,\"decision\":{\"requestId\":\"u_1\",\"style\":{\"schema_version\":\"adsos.ad-style/v1\",\"style_id\":\"unity_dark\",\"version\":\"1.2.0\",\"level\":\"L2\",\"tokens\":{\"dark_mode\":true,\"bg_color\":\"#111\",\"cta_bg\":\"#2563eb; background:url(javascript:alert(1))\",\"accent_color\":\"#10b981\",\"badge_bg\":\"#B30F172A\",\"border_radius\":\"16px\",\"padding\":\"14px\",\"countdown_seconds\":7},\"layout\":{\"direction\":\"row\",\"gap\":\"10px\",\"blocks\":[\"title\",\"media\",\"evil_block\",\"cta\",\"title\"]}}}}";

            var styleJson = AdsosStyleTokens.ExtractStyleJsonFromPayload(responsePayload);
            Assert.False(string.IsNullOrEmpty(styleJson));

            var tokens = AdsosStyleTokens.ParseJson(styleJson);
            Assert.Equal("adsos.ad-style/v1", tokens.SchemaVersion);
            Assert.Equal("unity_dark", tokens.StyleId);
            Assert.Equal("L2", tokens.Level);
            Assert.True(tokens.DarkMode);
            Assert.Equal("#111111", tokens.BgColor);
            // Injected cta_bg is rejected and falls back cleanly to accent_color.
            Assert.Equal("#10B981", tokens.CtaBgColor);
            Assert.Equal(16f, tokens.CornerRadiusPx);
            Assert.Equal(14f, tokens.PaddingPx);
            Assert.Equal(7, tokens.CountdownSeconds);
            Assert.Equal("row", tokens.Layout.direction);
            Assert.Equal(new[] { "title", "media", "cta" }, tokens.Layout.SanitizedBlockOrder());

            Assert.True(AdsosStyleTokens.TryParseHexColor("#B30F172A", out AdsosColorRgba badgeRgba));
            Assert.InRange(badgeRgba.A, 0.69f, 0.71f);
            Assert.Contains("--adsos-bg:#111111;", tokens.ToCssVariables());
            Assert.Contains("rgba(15,23,42,0.70)", tokens.BadgeBgRgba.ToCssString());
            Assert.Null(AdsosStyleTokens.SanitizeTokenValue("expression(alert(1))"));
            Assert.Null(AdsosStyleTokens.SanitizeTokenValue("url(https://evil.example/a)"));
        }

        [Fact]
        public void CountdownAndRewardStates_EnforceLockAndSingleFireUnlock()
        {
            var countdown = new AdsosCountdownState(2);
            Assert.False(countdown.IsCloseUnlocked);
            Assert.Equal("2s", countdown.CloseButtonText);
            Assert.False(countdown.TickSecond());
            Assert.Equal("1s", countdown.CloseButtonText);
            Assert.True(countdown.TickSecond());
            Assert.True(countdown.IsCloseUnlocked);
            Assert.Equal("×", countdown.CloseButtonText);

            var reward = new AdsosRewardState(2, new AdsosRewardItem("gems", 50));
            Assert.False(reward.IsUnlocked);
            Assert.False(reward.IsMuted);
            Assert.Equal("Watch 2s for Reward", reward.CapsuleText);

            reward.ToggleMute();
            Assert.True(reward.IsMuted);

            Assert.False(reward.TickSecond());
            Assert.Equal("Watch 1s for Reward", reward.CapsuleText);
            Assert.False(reward.HasEarnedReward);

            // Unlock transition fires strictly ONCE.
            Assert.True(reward.TickSecond());
            Assert.True(reward.IsUnlocked);
            Assert.True(reward.HasEarnedReward);
            Assert.Equal("Reward Unlocked ✓", reward.CapsuleText);
            Assert.Equal(1f, reward.ProgressFraction);

            // Extra ticks never re-fire reward.
            Assert.False(reward.TickSecond());
            Assert.False(reward.TickSecond());
        }

        [Fact]
        public void ZoneControlsAndRewardPolicy_ParseApplyAndFormatExactRewardCapsule()
        {
            const string payload = "{\"ok\":true,\"decision\":{\"requestId\":\"u_w2\",\"zoneControls\":{\"themeMode\":\"custom\",\"bgColor\":\"#0B1120\",\"textColor\":\"#F8FAFC\",\"accentColor\":\"#059669\",\"borderRadiusPx\":18,\"fontFamily\":\"Inter, sans-serif\",\"closeable\":true,\"closeDelaySec\":3,\"videoStartMuted\":true,\"appNativeRequireViewport1px\":true},\"rewardPolicy\":{\"rewardItem\":\"Gems\",\"rewardAmount\":500,\"verifyMode\":\"s2s\"}}}";

            var zcJson = AdsosStyleTokens.ExtractZoneControlsJsonFromPayload(payload);
            var zc = AdsosZoneControls.ParseJson(zcJson);
            Assert.NotNull(zc);
            Assert.Equal("custom", zc.themeMode);
            Assert.Equal("#059669", zc.accentColor);
            Assert.Equal(18, zc.borderRadiusPx);
            Assert.Equal(3, zc.closeDelaySec);
            Assert.True(zc.hasVideoStartMuted && zc.videoStartMuted);
            Assert.True(zc.appNativeRequireViewport1px);

            var merged = AdsosStyleTokens.Defaults().ApplyZoneControls(zc);
            Assert.Equal("#0B1120", merged.BgColor);
            Assert.Equal("#F8FAFC", merged.TextColor);
            Assert.Equal("#059669", merged.AccentColor);
            Assert.Equal("#059669", merged.CtaBgColor);
            Assert.Equal(18f, merged.CornerRadiusPx);
            Assert.Equal(3, merged.CountdownSeconds);
            Assert.Contains("--adsos-font:Inter, sans-serif;", merged.ToCssVariables());

            var rpJson = AdsosStyleTokens.ExtractRewardPolicyJsonFromPayload(payload);
            var rp = AdsosRewardPolicy.ParseJson(rpJson);
            Assert.NotNull(rp);
            Assert.Equal("Gems", rp.rewardItem);
            Assert.Equal(500, rp.rewardAmount);
            Assert.Equal("s2s", rp.verifyMode);

            var state = AdsosRewardState.FromPolicy(2, rp, initiallyMuted: zc.videoStartMuted);
            Assert.True(state.IsMuted);
            Assert.Equal("Watch 2s for +500 Gems", state.CapsuleText);
            Assert.False(state.TickSecond());
            Assert.Equal("Watch 1s for +500 Gems", state.CapsuleText);
            Assert.True(state.TickSecond());
            Assert.Equal("+500 Gems Unlocked ✓", state.CapsuleText);
            Assert.Equal("Gems", state.RewardItem.type);
            Assert.Equal(500, state.RewardItem.amount);
            Assert.False(state.TickSecond());
        }
    }
}
