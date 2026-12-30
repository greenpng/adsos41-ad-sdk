using System;
using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

namespace Adsos.Sdk.Core
{
    /// <summary>
    /// Privacy-safe structured `mobile_signals` model for Unity mobile/desktop builds
    /// (zero PII, zero hardware identifiers).
    /// </summary>
    [Serializable]
    public sealed class MobileSignalsData
    {
        public bool is_emulator;
        public bool is_rooted;
        public bool hook_detected;
        public int sensor_count;
        public bool missing_sensors;
        public bool is_simulator;
        public bool is_virtualized;
        public int emulator_score_bps;
        public string[] emulator_signals;
        public bool gl_renderer_suspicious;
        public bool abi_mismatch;
        public bool sensor_static_noise;
        public bool thermal_battery_static;
        public string app_bundle_id = "";
        public string platform = "unity";

        public string ToJson()
        {
            var sb = new StringBuilder("{");
            sb.Append("\"is_emulator\":").Append(is_emulator ? "true" : "false");
            sb.Append(",\"is_rooted\":").Append(is_rooted ? "true" : "false");
            sb.Append(",\"hook_detected\":").Append(hook_detected ? "true" : "false");
            sb.Append(",\"sensor_count\":").Append(Math.Max(0, sensor_count).ToString(CultureInfo.InvariantCulture));
            sb.Append(",\"missing_sensors\":").Append(missing_sensors ? "true" : "false");
            sb.Append(",\"is_simulator\":").Append(is_simulator ? "true" : "false");
            sb.Append(",\"is_virtualized\":").Append(is_virtualized ? "true" : "false");
            sb.Append(",\"emulator_score_bps\":").Append(Math.Max(0, Math.Min(10000, emulator_score_bps)).ToString(CultureInfo.InvariantCulture));
            if (emulator_signals != null && emulator_signals.Length > 0)
            {
                sb.Append(",\"emulator_signals\":[");
                int cap = Math.Min(8, emulator_signals.Length);
                for (int i = 0; i < cap; i++)
                {
                    if (i > 0) sb.Append(",");
                    sb.Append("\"").Append(AdsosCore.JsonEscape(emulator_signals[i] ?? "")).Append("\"");
                }
                sb.Append("]");
            }
            sb.Append(",\"gl_renderer_suspicious\":").Append(gl_renderer_suspicious ? "true" : "false");
            sb.Append(",\"abi_mismatch\":").Append(abi_mismatch ? "true" : "false");
            sb.Append(",\"sensor_static_noise\":").Append(sensor_static_noise ? "true" : "false");
            sb.Append(",\"thermal_battery_static\":").Append(thermal_battery_static ? "true" : "false");
            if (!string.IsNullOrWhiteSpace(app_bundle_id))
                sb.Append(",\"app_bundle_id\":\"").Append(AdsosCore.JsonEscape(app_bundle_id.Trim())).Append("\"");
            sb.Append(",\"platform\":\"").Append(AdsosCore.JsonEscape(string.IsNullOrWhiteSpace(platform) ? "unity" : platform.Trim())).Append("\"");
            sb.Append("}");
            return sb.ToString();
        }
    }

    /// <summary>
    /// Cross-platform Unity device integrity bridge:
    ///  - Android device: delegates via `AndroidJavaClass` to `io.adsos.sdk.AdsosDeviceIntegrity`
    ///  - iOS device: delegates via `__Internal` P/Invoke to `adsos_ios_collect_mobile_signals_json`
    ///  - Unity Editor / Desktop / .NET 8 tests: clean fallback with zero crashes & zero PII
    /// </summary>
    public static class AdsosDeviceIntegrity
    {
        public static Func<string> CustomCollectorOverride;

#if UNITY_IOS && !UNITY_EDITOR
        [DllImport("__Internal")]
        private static extern IntPtr adsos_ios_collect_mobile_signals_json();
#endif

        public static string CollectMobileSignalsJson(string appBundleId = "")
        {
            if (CustomCollectorOverride != null)
            {
                var custom = CustomCollectorOverride();
                if (!string.IsNullOrWhiteSpace(custom)) return custom;
            }

#if UNITY_ANDROID && !UNITY_EDITOR
            try
            {
                using (var unityPlayer = new UnityEngine.AndroidJavaClass("com.unity3d.player.UnityPlayer"))
                using (var activity = unityPlayer.GetStatic<UnityEngine.AndroidJavaObject>("currentActivity"))
                using (var integrityClass = new UnityEngine.AndroidJavaClass("io.adsos.sdk.AdsosDeviceIntegrity"))
                {
                    var signalsObj = integrityClass.CallStatic<UnityEngine.AndroidJavaObject>("collect", activity, 0L);
                    var jsonObj = signalsObj?.Call<UnityEngine.AndroidJavaObject>("toJson");
                    var jsonStr = jsonObj?.Call<string>("toString");
                    if (!string.IsNullOrWhiteSpace(jsonStr)) return jsonStr;
                }
            }
            catch
            {
                // Degrade gracefully when native Android AAR helper is not bundled.
            }
#elif UNITY_IOS && !UNITY_EDITOR
            try
            {
                var ptr = adsos_ios_collect_mobile_signals_json();
                if (ptr != IntPtr.Zero)
                {
                    var nativeJson = Marshal.PtrToStringUTF8(ptr);
                    if (!string.IsNullOrWhiteSpace(nativeJson)) return nativeJson;
                }
            }
            catch
            {
                // Degrade gracefully when iOS native plugin symbol is absent.
            }
#endif

            return BuildFallbackSignals(appBundleId).ToJson();
        }

        public static MobileSignalsData BuildFallbackSignals(string appBundleId = "", string graphicsDeviceName = "")
        {
            var glLow = (graphicsDeviceName ?? "").ToLowerInvariant();
            bool glSuspicious = !string.IsNullOrEmpty(glLow) && (
                glLow.Contains("swiftshader") ||
                glLow.Contains("llvmpipe") ||
                glLow.Contains("bluestacks") ||
                glLow.Contains("android emulator") ||
                glLow.Contains("vmware") ||
                glLow.Contains("virtualbox"));
#if UNITY_EDITOR
            string plat = "unity_editor";
#else
            string plat = "unity";
#endif
            return new MobileSignalsData
            {
                is_emulator = glSuspicious,
                gl_renderer_suspicious = glSuspicious,
                emulator_score_bps = glSuspicious ? 3000 : 0,
                emulator_signals = glSuspicious ? new[] { "gl_renderer_software_or_vm" } : null,
                app_bundle_id = appBundleId ?? "",
                platform = plat
            };
        }
    }
}
