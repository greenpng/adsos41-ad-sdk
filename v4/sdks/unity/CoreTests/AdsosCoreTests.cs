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

        [Fact]
        public void AdsosCryptoEnvelope_MatchesExactP256GoldenVectorAndEd25519Manifest()
        {
            const string serverDHex = "bc897f89807531bf015b2a121b65724f31d833b7918083987912486313ff05d4";
            const string serverPubHex = "0423930d5551ee1d9ebe27f4656ef7c5d6e37c6e36ac4622023b35878b18996aec742aab32f27b3dadc696c598d412d25270b626cf961d5719dca836b869891c24";
            const string serverPubB64u = "BCOTDVVR7h2evif0ZW73xdbjfG42rEYiAjs1h4sYmWrsdCqrMvJ7Pa3GlsWY1BLSUnC2Js-WHVcZ3Kg2uGmJHCQ";
            const string clientDHex = "894bd35d4aefced576480ef151420dd8f120a89186966166cdf790ab934a8855";
            const string clientPubHex = "04e95d1fe12c6ece85bb71dd42c4b8698564995b7439e5f7b51342c957bbbc14e934aec9d0871ad7140df898a64be5608c4b005faf9b54775b34e9a7575568c6d5";
            const string clientPubB64u = "BOldH-Esbs6Fu3HdQsS4aYVkmVt0OeX3tRNCyVe7vBTpNK7J0Ica1xQN-JimS-VgjEsAX6-bVHdbNOmnV1VoxtU";
            const string nonceHex = "00112233445566778899aabbccddeeff";
            const string nonceB64u = "ABEiM0RVZneImaq7zN3u_w";

            var serverPubRaw = AdsosCryptoEnvelope.HexToBytes(serverPubHex);
            var serverDRaw = AdsosCryptoEnvelope.HexToBytes(serverDHex);
            var clientDRaw = AdsosCryptoEnvelope.HexToBytes(clientDHex);
            var clientPubRaw = AdsosCryptoEnvelope.HexToBytes(clientPubHex);
            var nonceRaw = AdsosCryptoEnvelope.HexToBytes(nonceHex);

            var meta = new AdsosCryptoEnvelope.RequestEnvelopeMeta
            {
                Kid = "ak_2026_12_vec1",
                Alg = AdsosCryptoEnvelope.AlgP256,
                BrandId = "br_vec_alpha",
                AppId = "com.example.adsos.vec",
                ZoneId = "zn_app_vec_01",
                SdkVer = "android/4.2.0",
                TsMs = 1798608000000L,
                NonceB64u = nonceB64u,
                HttpMethod = "POST",
                HttpPath = "/v1/ad/request"
            };

            const string expectedReqAad = "adsos-enc-v1|req|ak_2026_12_vec1|P256-HKDF-SHA256-AES256GCM|br_vec_alpha|com.example.adsos.vec|zn_app_vec_01|1798608000000|ABEiM0RVZneImaq7zN3u_w|android/4.2.0|POST|/v1/ad/request";
            Assert.Equal(expectedReqAad, AdsosCryptoEnvelope.BuildRequestAadString(meta));

            const string reqPlaintext = "{\"brand_id\":\"br_vec_alpha\",\"app_id\":\"com.example.adsos.vec\",\"zone_id\":\"zn_app_vec_01\",\"publisher_type\":\"mobile_app\",\"format\":\"300x250\",\"request_id\":\"req_vec_app_001\"}";
            const string expectedReqCt = "0GvV_0e0wPEo15fpJLng7IcPTQh2p_iV7N2-10KVC5pdQOdiH84AvG5JAfhNbBQCjaCKXIPefTTH3mxCmnhCBgPX8U1mErzi4Ql75Oc09f_Bj0x7W_Ptp1Aa1bnqqYHltrPDtzHN1CmXLt4INIyQhIZYQK5Np4wOMaEhjf54QBXifsW9OBw2-eupX7xgsGHcP_ZT6efT0dDjdoNC6dMsayi9FnCZYqVL_4wGl6_rQaA1FfV6aQ8";

            var sealedReq = AdsosCryptoEnvelope.SealRequestDeterministic(reqPlaintext, serverPubRaw, clientDRaw, clientPubRaw, nonceRaw, meta);
            Assert.Equal("e601ebd11a1bd3ad6498aa0e2e77e76dea5974af40f113aa95a56b904eabf46c", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.SharedZ));
            Assert.Equal("0fcc775fb21376bce135c454d7caa36daf9ce114fe865ec524a48cf91c1acaa0", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.Salt));
            Assert.Equal("1a6d01ab05efe716076625bcff441492c072f458b2d99126751bcf99aa1c8af5", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.Prk));
            Assert.Equal("3c09ed06777ecce2375ea71e7cddb70ab9223f9eda28895f11ca0810e15fda86", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.ReqKey));
            Assert.Equal("fac780490aedf0b60fedba95", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.ReqIv));
            Assert.Equal("ed274b7f07adba3a74b1109b288240890d41863f25af37a547d47796a4f072fd", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.RespKey));
            Assert.Equal("93ad5f17988a3a393645cbc9", AdsosCryptoEnvelope.BytesToHex(sealedReq.Derived.RespIv));
            Assert.Equal(clientPubB64u, sealedReq.EpkB64u);
            Assert.Equal(expectedReqCt, sealedReq.CtB64u);

            var (openedReq, serverDerived) = AdsosCryptoEnvelope.OpenRequestForTest(meta, sealedReq.EpkB64u, sealedReq.CtB64u, serverDRaw, serverPubRaw);
            Assert.Equal(reqPlaintext, openedReq);

            const string respPlaintext = "{\"request_id\":\"req_vec_app_001\",\"fill\":true,\"creative_id\":\"cr_vec_001\",\"format\":\"300x250\"}";
            const string expectedRespCt = "njRsg_42yUxOC10YEsEgLHY2sU6JgiUgk8Zn0ZhqrwsUY7_xu-pc8nQlit_DHSq4eipldCtZOvLt4mT42e_9EK5MmTJSz9L87HOnSOFQuvvncbPcD77PJ0GyUQSRrWfmL-G4uHcyUa-fpw";
            var respCt = AdsosCryptoEnvelope.SealResponseCtForTest(respPlaintext, serverDerived, "ak_2026_12_vec1", "br_vec_alpha", "com.example.adsos.vec", nonceB64u, 200);
            Assert.Equal(expectedRespCt, respCt);

            var openedResp = AdsosCryptoEnvelope.OpenResponse("ak_2026_12_vec1", nonceB64u, respCt, sealedReq.Session, 200);
            Assert.Equal(respPlaintext, openedResp);
            Assert.ThrowsAny<System.Security.Cryptography.CryptographicException>(() =>
                AdsosCryptoEnvelope.OpenResponse("ak_2026_12_vec1", nonceB64u, respCt, sealedReq.Session, 201));
            sealedReq.Session.Zeroize();

            // Ed25519 manifest golden vector verification
            var cfg = new AdsosCryptoEnvelope.AppCryptoConfig
            {
                version = 1,
                active_kid = "ak_2026_12_vec1",
                keys = new System.Collections.Generic.List<AdsosCryptoEnvelope.AppCryptoKey>
                {
                    new AdsosCryptoEnvelope.AppCryptoKey
                    {
                        kid = "ak_2026_12_vec1",
                        alg = AdsosCryptoEnvelope.AlgP256,
                        pub = serverPubB64u,
                        expires_at = "2027-01-30T00:00:00Z"
                    }
                },
                manifest_sig_alg = "ed25519",
                manifest_sig_kid = "mk_root_vec1",
                manifest_sig = "833112bc0141887072a3edd4b9efb247793636583990d6e70801bb819f4cab6d7a55a16004a5917479e6b2a52a4af60faea0e85f4d8e04a1b32f17ce11d31c0e",
                mode = "optional"
            };
            var rootPubRaw = AdsosCryptoEnvelope.Base64UrlDecode("0KPV9MguM83_CjWQJV2vPDtjlzIgzhd9Bid1pMtW5Z0");
            Assert.True(AdsosCryptoEnvelope.VerifyKeyManifest(cfg, rootPubRaw));
            cfg.mode = "strict";
            Assert.False(AdsosCryptoEnvelope.VerifyKeyManifest(cfg, rootPubRaw));
        }

        [Fact]
        public void DeviceIntegrity_SerializesMobileSignalsIntoAdRequestBody()
        {
            var emu = AdsosDeviceIntegrity.BuildFallbackSignals("com.example.game", "Google SwiftShader");
            Assert.True(emu.is_emulator);
            Assert.True(emu.gl_renderer_suspicious);

            var clean = AdsosDeviceIntegrity.BuildFallbackSignals("com.example.game", "Apple A17 Pro GPU");
            Assert.False(clean.is_emulator);

            var body = AdsosCore.BuildRequestBody(
                "unity_sig_1", "s1", "z1", "p1", "mobile", "en", 1080, 1920, "US",
                new ConsentData { region = "NONE" }, null, "", "br_1", null, null, clean.ToJson(), "com.example.game");
            using var doc = JsonDocument.Parse(body);
            Assert.Equal("com.example.game", doc.RootElement.GetProperty("app_id").GetString());
            Assert.False(doc.RootElement.GetProperty("mobile_signals").GetProperty("is_emulator").GetBoolean());
            Assert.Equal("com.example.game", doc.RootElement.GetProperty("mobile_signals").GetProperty("app_bundle_id").GetString());
        }
    }
}
