using System;
using System.Collections.Generic;
using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;

namespace Adsos.Sdk.Core
{
    /// <summary>
    /// Pure C# (.NET 8 / Unity) implementation of the AdsOS 4.1 `adsos-enc-v1` App SDK
    /// encryption protocol:
    ///  - ECDH on NIST P-256 (`secp256r1`, uncompressed 65-byte SEC1 public key `0x04 || X || Y`)
    ///  - RFC 5869 HKDF-SHA256 with direction-separated request/response keys & 12-byte GCM IVs
    ///  - AES-256-GCM with canonical pipe-delimited AAD binding
    ///  - Pure RFC 8032 Ed25519 key-manifest signature verification (zero external deps)
    /// </summary>
    public static class AdsosCryptoEnvelope
    {
        public const int ProtocolVersion = 1;
        public const string MediaType = "application/vnd.adsos.enc.v1+json";
        public const string AlgP256 = "P256-HKDF-SHA256-AES256GCM";
        public const string HeaderServerTimeMs = "X-AdsOS-Server-Time-Ms";

        private const int NonceBytes = 16;
        private const int AesKeyBytes = 32;
        private const int GcmIvBytes = 12;
        private const int GcmTagBytes = 16;
        private const int DerivedMaterialBytes = AesKeyBytes + GcmIvBytes;

        public sealed class AppCryptoKey
        {
            public string kid = "";
            public string alg = "";
            public string pub = "";
            public string expires_at = "";
        }

        public sealed class AppCryptoConfig
        {
            public int version = ProtocolVersion;
            public string active_kid = "";
            public List<AppCryptoKey> keys = new List<AppCryptoKey>();
            public string manifest_sig_alg = "";
            public string manifest_sig_kid = "";
            public string manifest_sig = "";
            public List<string> spki_pins_sha256 = new List<string>();
            public string mode = "off";

            public AppCryptoKey ActiveKey()
            {
                if (keys == null) return null;
                foreach (var k in keys)
                {
                    if (k != null && k.kid == active_kid && k.alg == AlgP256 && !string.IsNullOrEmpty(k.pub))
                        return k;
                }
                foreach (var k in keys)
                {
                    if (k != null && k.alg == AlgP256 && !string.IsNullOrEmpty(k.pub))
                        return k;
                }
                return null;
            }

            public bool IsEnabled()
            {
                return !string.Equals((mode ?? "off").Trim(), "off", StringComparison.OrdinalIgnoreCase)
                       && ActiveKey() != null;
            }
        }

        public sealed class RequestEnvelopeMeta
        {
            public string Kid = "";
            public string Alg = AlgP256;
            public string BrandId = "";
            public string AppId = "";
            public string ZoneId = "";
            public string SdkVer = "unity/4.2.0";
            public long TsMs;
            public string NonceB64u = "";
            public string HttpMethod = "POST";
            public string HttpPath = "";
        }

        public sealed class DerivedMaterial
        {
            public byte[] SharedZ;
            public byte[] Salt;
            public byte[] Prk;
            public byte[] ReqKey;
            public byte[] ReqIv;
            public byte[] RespKey;
            public byte[] RespIv;
        }

        public sealed class CryptoSession
        {
            public string Kid { get; }
            public string BrandId { get; }
            public string AppId { get; }
            public string NonceB64u { get; }
            internal byte[] RespKey { get; }
            internal byte[] RespIv { get; }

            internal CryptoSession(string kid, string brandId, string appId, string nonceB64u, byte[] respKey, byte[] respIv)
            {
                Kid = kid;
                BrandId = brandId;
                AppId = appId;
                NonceB64u = nonceB64u;
                RespKey = respKey;
                RespIv = respIv;
            }

            public void Zeroize()
            {
                if (RespKey != null) Array.Clear(RespKey, 0, RespKey.Length);
                if (RespIv != null) Array.Clear(RespIv, 0, RespIv.Length);
            }
        }

        public sealed class SealedRequest
        {
            public string EnvelopeJson;
            public string EpkB64u;
            public string CtB64u;
            public string NonceB64u;
            public CryptoSession Session;
            public DerivedMaterial Derived;
        }

        // --- Canonical AAD & Manifest Formatting ---

        public static string BuildRequestAadString(RequestEnvelopeMeta meta)
        {
            return string.Join("|", new[]
            {
                "adsos-enc-v1",
                "req",
                meta.Kid ?? "",
                meta.Alg ?? AlgP256,
                meta.BrandId ?? "",
                meta.AppId ?? "",
                meta.ZoneId ?? "",
                meta.TsMs.ToString(CultureInfo.InvariantCulture),
                meta.NonceB64u ?? "",
                meta.SdkVer ?? "",
                (meta.HttpMethod ?? "POST").ToUpperInvariant(),
                meta.HttpPath ?? ""
            });
        }

        public static byte[] BuildRequestAad(RequestEnvelopeMeta meta)
        {
            return Encoding.UTF8.GetBytes(BuildRequestAadString(meta));
        }

        public static string BuildResponseAadString(string kid, string brandId, string appId, string nonceB64u, int httpStatus)
        {
            return string.Join("|", new[]
            {
                "adsos-enc-v1",
                "resp",
                kid ?? "",
                brandId ?? "",
                appId ?? "",
                nonceB64u ?? "",
                httpStatus.ToString(CultureInfo.InvariantCulture)
            });
        }

        public static byte[] BuildResponseAad(string kid, string brandId, string appId, string nonceB64u, int httpStatus)
        {
            return Encoding.UTF8.GetBytes(BuildResponseAadString(kid, brandId, appId, nonceB64u, httpStatus));
        }

        public static string BuildCanonicalManifestString(AppCryptoConfig config)
        {
            var sorted = new List<AppCryptoKey>(config.keys ?? new List<AppCryptoKey>());
            sorted.Sort((a, b) => string.CompareOrdinal(a?.kid ?? "", b?.kid ?? ""));
            var lines = new List<string>
            {
                "adsos-enc-manifest-v1",
                config.version.ToString(CultureInfo.InvariantCulture),
                config.active_kid ?? "",
                config.mode ?? ""
            };
            foreach (var k in sorted)
            {
                if (k == null) continue;
                lines.Add((k.kid ?? "") + "|" + (k.alg ?? "") + "|" + (k.pub ?? "") + "|" + (k.expires_at ?? ""));
            }
            return string.Join("\n", lines);
        }

        public static bool VerifyKeyManifest(AppCryptoConfig config, byte[] pinnedRootPubRaw)
        {
            if (config == null || pinnedRootPubRaw == null || pinnedRootPubRaw.Length != 32) return false;
            if (!string.Equals(config.manifest_sig_alg ?? "", "ed25519", StringComparison.OrdinalIgnoreCase)) return false;
            byte[] sigBytes;
            try
            {
                sigBytes = HexToBytes(config.manifest_sig ?? "");
            }
            catch
            {
                return false;
            }
            if (sigBytes.Length != 64) return false;
            var msg = Encoding.UTF8.GetBytes(BuildCanonicalManifestString(config));
            return VerifyEd25519(pinnedRootPubRaw, msg, sigBytes);
        }

        // --- KDF (HKDF-SHA256) ---

        public static DerivedMaterial DeriveMaterial(
            byte[] epkClientRaw,
            byte[] spkServerRaw,
            byte[] sharedZ,
            byte[] nonceRaw,
            string kid,
            string appId)
        {
            var normZ = NormalizeFixedBytes(sharedZ, 32);
            var saltBuf = new byte[epkClientRaw.Length + spkServerRaw.Length + nonceRaw.Length];
            Buffer.BlockCopy(epkClientRaw, 0, saltBuf, 0, epkClientRaw.Length);
            Buffer.BlockCopy(spkServerRaw, 0, saltBuf, epkClientRaw.Length, spkServerRaw.Length);
            Buffer.BlockCopy(nonceRaw, 0, saltBuf, epkClientRaw.Length + spkServerRaw.Length, nonceRaw.Length);

            byte[] salt;
            using (var sha = SHA256.Create())
            {
                salt = sha.ComputeHash(saltBuf);
            }

            var prk = HmacSha256(salt, normZ);
            var reqInfo = Encoding.UTF8.GetBytes("adsos4:app-enc:v1:req|" + kid + "|" + appId);
            var respInfo = Encoding.UTF8.GetBytes("adsos4:app-enc:v1:resp|" + kid + "|" + appId);

            var reqMat = HkdfExpandSha256(prk, reqInfo, DerivedMaterialBytes);
            var respMat = HkdfExpandSha256(prk, respInfo, DerivedMaterialBytes);

            var reqKey = new byte[AesKeyBytes];
            var reqIv = new byte[GcmIvBytes];
            var respKey = new byte[AesKeyBytes];
            var respIv = new byte[GcmIvBytes];
            Buffer.BlockCopy(reqMat, 0, reqKey, 0, AesKeyBytes);
            Buffer.BlockCopy(reqMat, AesKeyBytes, reqIv, 0, GcmIvBytes);
            Buffer.BlockCopy(respMat, 0, respKey, 0, AesKeyBytes);
            Buffer.BlockCopy(respMat, AesKeyBytes, respIv, 0, GcmIvBytes);

            return new DerivedMaterial
            {
                SharedZ = normZ,
                Salt = salt,
                Prk = prk,
                ReqKey = reqKey,
                ReqIv = reqIv,
                RespKey = respKey,
                RespIv = respIv
            };
        }

        // --- Request Seal & Response Open ---

        public static SealedRequest SealRequest(
            string plaintextUtf8,
            string serverPubB64u,
            string kid,
            string brandId,
            string appId,
            string zoneId,
            string sdkVer,
            string httpMethod,
            string httpPath,
            long tsMs)
        {
            var nonceRaw = new byte[NonceBytes];
            RandomNumberGenerator.Fill(nonceRaw);
            var serverPubRaw = Base64UrlDecode(serverPubB64u);

            using (var eph = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256))
            {
                var epkParams = eph.ExportParameters(true);
                var epkRaw = EncodeUncompressedP256(epkParams.Q.X, epkParams.Q.Y);
                var meta = new RequestEnvelopeMeta
                {
                    Kid = kid,
                    Alg = AlgP256,
                    BrandId = brandId,
                    AppId = appId,
                    ZoneId = zoneId,
                    SdkVer = sdkVer,
                    TsMs = tsMs,
                    NonceB64u = Base64UrlEncode(nonceRaw),
                    HttpMethod = (httpMethod ?? "POST").ToUpperInvariant(),
                    HttpPath = httpPath ?? ""
                };
                return SealRequestWithEcdh(plaintextUtf8, serverPubRaw, eph, epkRaw, epkParams.D, nonceRaw, meta);
            }
        }

        /// <summary>
        /// Deterministic seal entry point for RFC / golden-vector interop tests.
        /// </summary>
        public static SealedRequest SealRequestDeterministic(
            string plaintextUtf8,
            byte[] serverPubRaw,
            byte[] clientEphemeralPrivateD,
            byte[] clientEphemeralPubRaw,
            byte[] nonceRaw,
            RequestEnvelopeMeta meta)
        {
            if (clientEphemeralPubRaw == null || clientEphemeralPubRaw.Length != 65 || clientEphemeralPubRaw[0] != 0x04)
                throw new ArgumentException("Expected 65-byte uncompressed P-256 client public key");

            var x = new byte[32];
            var y = new byte[32];
            Buffer.BlockCopy(clientEphemeralPubRaw, 1, x, 0, 32);
            Buffer.BlockCopy(clientEphemeralPubRaw, 33, y, 0, 32);

            var ecParams = new ECParameters
            {
                Curve = ECCurve.NamedCurves.nistP256,
                D = NormalizeFixedBytes(clientEphemeralPrivateD, 32),
                Q = new ECPoint { X = x, Y = y }
            };
            using (var eph = ECDiffieHellman.Create(ecParams))
            {
                return SealRequestWithEcdh(plaintextUtf8, serverPubRaw, eph, clientEphemeralPubRaw, ecParams.D, nonceRaw, meta);
            }
        }

        private static SealedRequest SealRequestWithEcdh(
            string plaintextUtf8,
            byte[] serverPubRaw,
            ECDiffieHellman clientEphemeral,
            byte[] clientEphemeralPubRaw,
            byte[] clientEphemeralD,
            byte[] nonceRaw,
            RequestEnvelopeMeta meta)
        {
            if (serverPubRaw == null || serverPubRaw.Length != 65 || serverPubRaw[0] != 0x04)
                throw new ArgumentException("Expected 65-byte uncompressed P-256 server public key");
            if (nonceRaw == null || nonceRaw.Length != NonceBytes)
                throw new ArgumentException("Expected 16-byte nonce");

            var sharedZ = ComputeEcdhP256Raw(clientEphemeral, clientEphemeralD, serverPubRaw);
            var derived = DeriveMaterial(clientEphemeralPubRaw, serverPubRaw, sharedZ, nonceRaw, meta.Kid, meta.AppId);
            var aad = BuildRequestAad(meta);
            var ctWithTag = AesGcmEncrypt(derived.ReqKey, derived.ReqIv, Encoding.UTF8.GetBytes(plaintextUtf8 ?? ""), aad);

            var epkB64u = Base64UrlEncode(clientEphemeralPubRaw);
            var ctB64u = Base64UrlEncode(ctWithTag);

            var envJson = new StringBuilder("{")
                .Append("\"v\":").Append(ProtocolVersion)
                .Append(",\"alg\":\"").Append(AdsosCore.JsonEscape(meta.Alg)).Append("\"")
                .Append(",\"kid\":\"").Append(AdsosCore.JsonEscape(meta.Kid)).Append("\"")
                .Append(",\"brand_id\":\"").Append(AdsosCore.JsonEscape(meta.BrandId)).Append("\"")
                .Append(",\"app_id\":\"").Append(AdsosCore.JsonEscape(meta.AppId)).Append("\"")
                .Append(",\"zone_id\":\"").Append(AdsosCore.JsonEscape(meta.ZoneId)).Append("\"")
                .Append(",\"sdk_ver\":\"").Append(AdsosCore.JsonEscape(meta.SdkVer)).Append("\"")
                .Append(",\"ts_ms\":").Append(meta.TsMs.ToString(CultureInfo.InvariantCulture))
                .Append(",\"nonce\":\"").Append(AdsosCore.JsonEscape(meta.NonceB64u)).Append("\"")
                .Append(",\"epk\":\"").Append(AdsosCore.JsonEscape(epkB64u)).Append("\"")
                .Append(",\"ct\":\"").Append(AdsosCore.JsonEscape(ctB64u)).Append("\"")
                .Append("}")
                .ToString();

            var respKeyCopy = (byte[])derived.RespKey.Clone();
            var respIvCopy = (byte[])derived.RespIv.Clone();
            var session = new CryptoSession(meta.Kid, meta.BrandId, meta.AppId, meta.NonceB64u, respKeyCopy, respIvCopy);

            return new SealedRequest
            {
                EnvelopeJson = envJson,
                EpkB64u = epkB64u,
                CtB64u = ctB64u,
                NonceB64u = meta.NonceB64u,
                Session = session,
                Derived = derived
            };
        }

        public static string OpenResponse(
            string respKid,
            string respNonce,
            string respCtB64u,
            CryptoSession session,
            int httpStatus)
        {
            if (session == null) throw new ArgumentNullException(nameof(session));
            if (!string.Equals(respKid, session.Kid, StringComparison.Ordinal))
                throw new CryptographicException("Response kid mismatch");
            if (!string.Equals(respNonce, session.NonceB64u, StringComparison.Ordinal))
                throw new CryptographicException("Response nonce mismatch");
            var ctWithTag = Base64UrlDecode(respCtB64u);
            if (ctWithTag.Length < GcmTagBytes)
                throw new CryptographicException("Response ciphertext truncated");
            var aad = BuildResponseAad(session.Kid, session.BrandId, session.AppId, session.NonceB64u, httpStatus);
            var pt = AesGcmDecrypt(session.RespKey, session.RespIv, ctWithTag, aad);
            return Encoding.UTF8.GetString(pt);
        }

        public static (string Plaintext, DerivedMaterial Derived) OpenRequestForTest(
            RequestEnvelopeMeta meta,
            string epkB64u,
            string ctB64u,
            byte[] serverPrivateD,
            byte[] serverPubRaw)
        {
            var epkRaw = Base64UrlDecode(epkB64u);
            var nonceRaw = Base64UrlDecode(meta.NonceB64u);
            var ctWithTag = Base64UrlDecode(ctB64u);

            var sx = new byte[32];
            var sy = new byte[32];
            Buffer.BlockCopy(serverPubRaw, 1, sx, 0, 32);
            Buffer.BlockCopy(serverPubRaw, 33, sy, 0, 32);
            var serverParams = new ECParameters
            {
                Curve = ECCurve.NamedCurves.nistP256,
                D = NormalizeFixedBytes(serverPrivateD, 32),
                Q = new ECPoint { X = sx, Y = sy }
            };
            byte[] sharedZ;
            using (var serverEcdh = ECDiffieHellman.Create(serverParams))
            {
                sharedZ = ComputeEcdhP256Raw(serverEcdh, serverParams.D, epkRaw);
            }
            var derived = DeriveMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, meta.Kid, meta.AppId);
            var aad = BuildRequestAad(meta);
            var pt = AesGcmDecrypt(derived.ReqKey, derived.ReqIv, ctWithTag, aad);
            return (Encoding.UTF8.GetString(pt), derived);
        }

        public static string SealResponseCtForTest(
            string plaintextUtf8,
            DerivedMaterial derived,
            string kid,
            string brandId,
            string appId,
            string nonceB64u,
            int httpStatus)
        {
            var aad = BuildResponseAad(kid, brandId, appId, nonceB64u, httpStatus);
            var ctWithTag = AesGcmEncrypt(derived.RespKey, derived.RespIv, Encoding.UTF8.GetBytes(plaintextUtf8 ?? ""), aad);
            return Base64UrlEncode(ctWithTag);
        }

        // --- Primitives ---

        private static byte[] ComputeEcdhP256Raw(ECDiffieHellman ownEcdh, byte[] ownPrivateD, byte[] peerPubUncompressed65)
        {
#if NET8_0_OR_GREATER
            var px = new byte[32];
            var py = new byte[32];
            Buffer.BlockCopy(peerPubUncompressed65, 1, px, 0, 32);
            Buffer.BlockCopy(peerPubUncompressed65, 33, py, 0, 32);
            using (var peer = ECDiffieHellman.Create(new ECParameters
            {
                Curve = ECCurve.NamedCurves.nistP256,
                Q = new ECPoint { X = px, Y = py }
            }))
            {
                return NormalizeFixedBytes(ownEcdh.DeriveRawSecretAgreement(peer.PublicKey), 32);
            }
#else
            return ComputeP256EcdhPure(ownPrivateD, peerPubUncompressed65);
#endif
        }

        private static byte[] EncodeUncompressedP256(byte[] x, byte[] y)
        {
            var nx = NormalizeFixedBytes(x, 32);
            var ny = NormalizeFixedBytes(y, 32);
            var outBytes = new byte[65];
            outBytes[0] = 0x04;
            Buffer.BlockCopy(nx, 0, outBytes, 1, 32);
            Buffer.BlockCopy(ny, 0, outBytes, 33, 32);
            return outBytes;
        }

        private static byte[] HmacSha256(byte[] key, byte[] data)
        {
            using (var hmac = new HMACSHA256(key))
            {
                return hmac.ComputeHash(data);
            }
        }

        private static byte[] HkdfExpandSha256(byte[] prk, byte[] info, int length)
        {
            var output = new byte[length];
            var prev = Array.Empty<byte>();
            int offset = 0;
            byte counter = 1;
            while (offset < length)
            {
                var input = new byte[prev.Length + info.Length + 1];
                Buffer.BlockCopy(prev, 0, input, 0, prev.Length);
                Buffer.BlockCopy(info, 0, input, prev.Length, info.Length);
                input[input.Length - 1] = counter++;
                prev = HmacSha256(prk, input);
                int take = Math.Min(prev.Length, length - offset);
                Buffer.BlockCopy(prev, 0, output, offset, take);
                offset += take;
            }
            return output;
        }

        private static byte[] AesGcmEncrypt(byte[] key, byte[] iv, byte[] plaintext, byte[] aad)
        {
            var ct = new byte[plaintext.Length];
            var tag = new byte[GcmTagBytes];
#if NET8_0_OR_GREATER
            using (var gcm = new AesGcm(key, GcmTagBytes))
#else
            using (var gcm = new AesGcm(key))
#endif
            {
                gcm.Encrypt(iv, plaintext, ct, tag, aad);
            }
            var combined = new byte[ct.Length + GcmTagBytes];
            Buffer.BlockCopy(ct, 0, combined, 0, ct.Length);
            Buffer.BlockCopy(tag, 0, combined, ct.Length, GcmTagBytes);
            return combined;
        }

        private static byte[] AesGcmDecrypt(byte[] key, byte[] iv, byte[] ctWithTag, byte[] aad)
        {
            if (ctWithTag.Length < GcmTagBytes)
                throw new CryptographicException("Ciphertext shorter than GCM tag");
            int ctLen = ctWithTag.Length - GcmTagBytes;
            var ct = new byte[ctLen];
            var tag = new byte[GcmTagBytes];
            Buffer.BlockCopy(ctWithTag, 0, ct, 0, ctLen);
            Buffer.BlockCopy(ctWithTag, ctLen, tag, 0, GcmTagBytes);
            var pt = new byte[ctLen];
#if NET8_0_OR_GREATER
            using (var gcm = new AesGcm(key, GcmTagBytes))
#else
            using (var gcm = new AesGcm(key))
#endif
            {
                gcm.Decrypt(iv, ct, tag, pt, aad);
            }
            return pt;
        }

        // --- Pure RFC 8032 Ed25519 Verification ---

        private static readonly BigInteger EdP = (BigInteger.One << 255) - 19;
        private static readonly BigInteger EdL = (BigInteger.One << 252) + BigInteger.Parse("27742317777372353535851937790883648493", CultureInfo.InvariantCulture);
        private static readonly BigInteger EdD = Mod(new BigInteger(-121665) * ModInverse(new BigInteger(121666), EdP), EdP);
        private static readonly BigInteger EdSqrtM1 = BigInteger.ModPow(new BigInteger(2), (EdP - 1) >> 2, EdP);
        private static readonly BigInteger EdBy = Mod(new BigInteger(4) * ModInverse(new BigInteger(5), EdP), EdP);
        private static readonly BigInteger EdBx = ComputeEdBx();

        private struct EdPoint
        {
            public BigInteger X, Y, Z, T;
        }

        private static BigInteger Mod(BigInteger a, BigInteger m)
        {
            var r = a % m;
            return r.Sign < 0 ? r + m : r;
        }

        private static BigInteger ModInverse(BigInteger a, BigInteger p)
        {
            return BigInteger.ModPow(Mod(a, p), p - 2, p);
        }

        private static BigInteger ComputeEdBx()
        {
            var y2 = Mod(EdBy * EdBy, EdP);
            var x = RecoverEdX(Mod(y2 - 1, EdP), Mod(EdD * y2 + 1, EdP)).Value;
            if (!x.IsEven) x = EdP - x;
            return x;
        }

        private static BigInteger? RecoverEdX(BigInteger u, BigInteger v)
        {
            var v3 = BigInteger.ModPow(v, 3, EdP);
            var v7 = Mod(Mod(v3 * v3, EdP) * v, EdP);
            var exp = (EdP - 5) >> 3;
            var x = Mod(Mod(u * v3, EdP) * BigInteger.ModPow(Mod(u * v7, EdP), exp, EdP), EdP);
            var check = Mod(Mod(v * x, EdP) * x, EdP);
            var uMod = Mod(u, EdP);
            if (check != uMod)
            {
                if (check == Mod(EdP - uMod, EdP))
                    x = Mod(x * EdSqrtM1, EdP);
                else
                    return null;
            }
            return x;
        }

        private static EdPoint? DecodeEdPoint(byte[] raw32)
        {
            if (raw32 == null || raw32.Length != 32) return null;
            int sign = (raw32[31] >> 7) & 1;
            var copy = new byte[33]; // trailing 0 ensures unsigned little-endian in BigInteger
            Buffer.BlockCopy(raw32, 0, copy, 0, 32);
            copy[31] &= 0x7f;
            var y = new BigInteger(copy);
            if (y >= EdP) return null;
            var y2 = Mod(y * y, EdP);
            var xOpt = RecoverEdX(Mod(y2 - 1, EdP), Mod(EdD * y2 + 1, EdP));
            if (!xOpt.HasValue) return null;
            var x = xOpt.Value;
            if (x.IsZero && sign == 1) return null;
            int xBit = x.IsEven ? 0 : 1;
            if (xBit != sign) x = Mod(EdP - x, EdP);
            return new EdPoint { X = x, Y = y, Z = BigInteger.One, T = Mod(x * y, EdP) };
        }

        private static EdPoint EdAdd(EdPoint p1, EdPoint p2)
        {
            var a = Mod((p1.Y - p1.X) * (p2.Y - p2.X), EdP);
            var b = Mod((p1.Y + p1.X) * (p2.Y + p2.X), EdP);
            var c = Mod(2 * p1.T * p2.T * EdD, EdP);
            var d = Mod(2 * p1.Z * p2.Z, EdP);
            var e = Mod(b - a, EdP);
            var f = Mod(d - c, EdP);
            var g = Mod(d + c, EdP);
            var h = Mod(b + a, EdP);
            return new EdPoint
            {
                X = Mod(e * f, EdP),
                Y = Mod(g * h, EdP),
                Z = Mod(f * g, EdP),
                T = Mod(e * h, EdP)
            };
        }

        private static EdPoint EdMul(EdPoint p, BigInteger k)
        {
            var q = new EdPoint { X = BigInteger.Zero, Y = BigInteger.One, Z = BigInteger.One, T = BigInteger.Zero };
            while (k > BigInteger.Zero)
            {
                if (!k.IsEven) q = EdAdd(q, p);
                p = EdAdd(p, p);
                k >>= 1;
            }
            return q;
        }

        public static bool VerifyEd25519(byte[] pubRaw32, byte[] message, byte[] sig64)
        {
            if (pubRaw32 == null || pubRaw32.Length != 32 || sig64 == null || sig64.Length != 64) return false;
            var aOpt = DecodeEdPoint(pubRaw32);
            if (!aOpt.HasValue) return false;
            var rBytes = new byte[32];
            var sBytes = new byte[33];
            Buffer.BlockCopy(sig64, 0, rBytes, 0, 32);
            Buffer.BlockCopy(sig64, 32, sBytes, 0, 32);
            var rOpt = DecodeEdPoint(rBytes);
            if (!rOpt.HasValue) return false;
            var s = new BigInteger(sBytes);
            if (s >= EdL) return false;

            var hashIn = new byte[64 + message.Length];
            Buffer.BlockCopy(rBytes, 0, hashIn, 0, 32);
            Buffer.BlockCopy(pubRaw32, 0, hashIn, 32, 32);
            Buffer.BlockCopy(message, 0, hashIn, 64, message.Length);
            byte[] hBytes;
            using (var sha512 = SHA512.Create())
            {
                hBytes = sha512.ComputeHash(hashIn);
            }
            var hLe = new byte[hBytes.Length + 1];
            Buffer.BlockCopy(hBytes, 0, hLe, 0, hBytes.Length);
            var k = Mod(new BigInteger(hLe), EdL);

            var baseB = new EdPoint { X = EdBx, Y = EdBy, Z = BigInteger.One, T = Mod(EdBx * EdBy, EdP) };
            var lhs = EdMul(baseB, s);
            var rhs = EdAdd(rOpt.Value, EdMul(aOpt.Value, k));
            return Mod(lhs.X * rhs.Z - rhs.X * lhs.Z, EdP).IsZero
                   && Mod(lhs.Y * rhs.Z - rhs.Y * lhs.Z, EdP).IsZero;
        }

#if !NET8_0_OR_GREATER
        // Pure P-256 scalar multiplication fallback for Unity runtimes older than .NET 8
        private static readonly BigInteger P256P = BigInteger.Parse("115792089210356248762697446949407573530086143415290314195533631308867097853951", CultureInfo.InvariantCulture);

        private static BigInteger BigEndianUnsigned(byte[] be)
        {
            var le = new byte[be.Length + 1];
            for (int i = 0; i < be.Length; i++) le[be.Length - 1 - i] = be[i];
            return new BigInteger(le);
        }

        private static byte[] ToBigEndian32(BigInteger v)
        {
            var le = v.ToByteArray();
            var be = new byte[32];
            int len = Math.Min(32, le.Length);
            for (int i = 0; i < len; i++) be[31 - i] = le[i];
            return be;
        }

        private static (BigInteger X, BigInteger Y, bool Inf) P256Add((BigInteger X, BigInteger Y, bool Inf) p, (BigInteger X, BigInteger Y, bool Inf) q)
        {
            if (p.Inf) return q;
            if (q.Inf) return p;
            if (p.X == q.X)
            {
                if (Mod(p.Y + q.Y, P256P).IsZero) return (0, 0, true);
                var lam = Mod((3 * p.X * p.X - 3) * ModInverse(2 * p.Y, P256P), P256P);
                var xr = Mod(lam * lam - 2 * p.X, P256P);
                var yr = Mod(lam * (p.X - xr) - p.Y, P256P);
                return (xr, yr, false);
            }
            var s = Mod((q.Y - p.Y) * ModInverse(q.X - p.X, P256P), P256P);
            var rx = Mod(s * s - p.X - q.X, P256P);
            var ry = Mod(s * (p.X - rx) - p.Y, P256P);
            return (rx, ry, false);
        }

        private static byte[] ComputeP256EcdhPure(byte[] dBytes, byte[] peerPub65)
        {
            var px = new byte[32];
            var py = new byte[32];
            Buffer.BlockCopy(peerPub65, 1, px, 0, 32);
            Buffer.BlockCopy(peerPub65, 33, py, 0, 32);
            var pt = (BigEndianUnsigned(px), BigEndianUnsigned(py), false);
            var acc = (BigInteger.Zero, BigInteger.Zero, true);
            var k = BigEndianUnsigned(dBytes);
            while (k > BigInteger.Zero)
            {
                if (!k.IsEven) acc = P256Add(acc, pt);
                pt = P256Add(pt, pt);
                k >>= 1;
            }
            return ToBigEndian32(acc.Item1);
        }
#endif

        // --- RFC 4648 Section 5 base64url (no padding) & hex utilities ---

        public static string Base64UrlEncode(byte[] data)
        {
            if (data == null || data.Length == 0) return "";
            return Convert.ToBase64String(data).Replace('+', '-').Replace('/', '_').TrimEnd('=');
        }

        public static byte[] Base64UrlDecode(string encoded)
        {
            if (string.IsNullOrWhiteSpace(encoded)) return Array.Empty<byte>();
            var s = encoded.Trim().Replace('-', '+').Replace('_', '/');
            int rem = s.Length % 4;
            if (rem == 2) s += "==";
            else if (rem == 3) s += "=";
            else if (rem == 1) throw new FormatException("Invalid base64url length");
            return Convert.FromBase64String(s);
        }

        public static byte[] HexToBytes(string hex)
        {
            var clean = (hex ?? "").Trim();
            if (clean.Length % 2 != 0) throw new FormatException("Odd hex length");
            var outBytes = new byte[clean.Length / 2];
            for (int i = 0; i < outBytes.Length; i++)
            {
                outBytes[i] = Convert.ToByte(clean.Substring(i * 2, 2), 16);
            }
            return outBytes;
        }

        public static string BytesToHex(byte[] data)
        {
            if (data == null) return "";
            var sb = new StringBuilder(data.Length * 2);
            for (int i = 0; i < data.Length; i++)
                sb.Append(data[i].ToString("x2", CultureInfo.InvariantCulture));
            return sb.ToString();
        }

        private static byte[] NormalizeFixedBytes(byte[] raw, int size)
        {
            if (raw.Length == size) return raw;
            var outBytes = new byte[size];
            if (raw.Length > size)
                Buffer.BlockCopy(raw, raw.Length - size, outBytes, 0, size);
            else
                Buffer.BlockCopy(raw, 0, outBytes, size - raw.Length, raw.Length);
            return outBytes;
        }
    }
}
