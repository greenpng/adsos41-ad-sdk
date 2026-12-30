// AdsOS 4.1 React Native Security Bridge & `adsos-enc-v1` Protocol Implementation — MIT License
// Supports NativeModules/TurboModule (`AdsosNativeSecurity`) delegation on Android/iOS
// plus pure Node `node:crypto` / WebCrypto `adsos-enc-v1` (P-256 & X25519 + HKDF-SHA256 +
// AES-256-GCM + Ed25519 key-manifest verification) for JS/TS runtimes and Node unit tests.

export const ADSOS_ENC_VERSION = 1;
export const ADSOS_ENC_MEDIA_TYPE = 'application/vnd.adsos.enc.v1+json';
export const ADSOS_ENC_ALG_P256 = 'P256-HKDF-SHA256-AES256GCM';
export const ADSOS_ENC_ALG_X25519 = 'X25519-HKDF-SHA256-AES256GCM';
export const ADSOS_SERVER_TIME_HEADER = 'X-AdsOS-Server-Time-Ms';

export interface MobileSignals {
  is_emulator?: boolean;
  is_rooted?: boolean;
  hook_detected?: boolean;
  sensor_count?: number;
  missing_sensors?: boolean;
  is_simulator?: boolean;
  is_virtualized?: boolean;
  emulator_score_bps?: number;
  emulator_signals?: string[];
  gl_renderer_suspicious?: boolean;
  abi_mismatch?: boolean;
  sensor_static_noise?: boolean;
  thermal_battery_static?: boolean;
  app_crypto_verified?: boolean;
  app_crypto_mode?: string;
  app_crypto_key_id?: string;
  attestation_tier?: string;
  app_access_risk?: string;
  app_bundle_id?: string;
  platform?: string;
}

export interface AppCryptoKey {
  kid: string;
  alg: string;
  pub: string;
  expires_at?: string;
}

export interface AppCryptoConfig {
  version: number;
  active_kid: string;
  keys: AppCryptoKey[];
  manifest_sig_alg?: string;
  manifest_sig_kid?: string;
  manifest_sig?: string;
  spki_pins_sha256?: string[];
  mode: 'off' | 'optional' | 'strict' | string;
}

export interface RequestEnvelopeMeta {
  kid: string;
  alg: string;
  brandId: string;
  appId: string;
  zoneId: string;
  sdkVer: string;
  tsMs: number;
  nonceB64u: string;
  httpMethod: string;
  httpPath: string;
}

export interface RequestWireEnvelope {
  v: number;
  alg: string;
  kid: string;
  brand_id: string;
  app_id: string;
  zone_id: string;
  sdk_ver: string;
  ts_ms: number;
  nonce: string;
  epk: string;
  ct: string;
}

export interface ResponseWireEnvelope {
  v: number;
  kid: string;
  nonce: string;
  ct: string;
}

export interface DerivedCryptoMaterial {
  sharedZ: Uint8Array;
  salt: Uint8Array;
  prk: Uint8Array;
  reqKey: Uint8Array;
  reqIv: Uint8Array;
  respKey: Uint8Array;
  respIv: Uint8Array;
}

export interface CryptoSession {
  kid: string;
  brandId: string;
  appId: string;
  nonceB64u: string;
  respKey: Uint8Array;
  respIv: Uint8Array;
  nativeSessionId?: string;
  zeroize: () => void;
}

export interface SealedRequestEnvelope {
  envelope: RequestWireEnvelope;
  session: CryptoSession;
  derived?: DerivedCryptoMaterial;
}

export interface NativeSecurityModuleLike {
  collectMobileSignals?: () => Promise<MobileSignals | null>;
  requestAttestation?: (args: Record<string, unknown>) => Promise<Record<string, unknown> | null>;
  verifyKeyManifest?: (args: Record<string, unknown>) => Promise<boolean>;
  sealRequestEnvelope?: (args: Record<string, unknown>) => Promise<{ envelope: RequestWireEnvelope; session_id?: string } | null>;
  openResponseEnvelope?: (args: Record<string, unknown>) => Promise<string | null>;
}

// --- RFC 4648 Section 5 base64url (no padding) & hex utilities ---

export function base64UrlEncode(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(encoded: string): Uint8Array {
  const clean = String(encoded || '').trim().replace(/-/g, '+').replace(/_/g, '/');
  const rem = clean.length % 4;
  if (rem === 1) throw new Error('Invalid base64url length');
  const padded = rem === 0 ? clean : clean + '='.repeat(4 - rem);
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(padded, 'base64'));
  }
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim();
  if (clean.length % 2 !== 0) throw new Error('Odd hex length');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    const val = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(val)) throw new Error('Invalid hex character');
    out[i] = val;
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function utf8Bytes(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

// --- Canonical AAD & Manifest Formatting ---

export function buildRequestAadString(meta: RequestEnvelopeMeta): string {
  return [
    'adsos-enc-v1',
    'req',
    meta.kid,
    meta.alg,
    meta.brandId,
    meta.appId,
    meta.zoneId,
    String(meta.tsMs),
    meta.nonceB64u,
    meta.sdkVer,
    String(meta.httpMethod || 'POST').toUpperCase(),
    meta.httpPath,
  ].join('|');
}

export function buildResponseAadString(
  kid: string,
  brandId: string,
  appId: string,
  nonceB64u: string,
  httpStatus: number,
): string {
  return [
    'adsos-enc-v1',
    'resp',
    kid,
    brandId,
    appId,
    nonceB64u,
    String(httpStatus),
  ].join('|');
}

export function buildCanonicalManifestString(config: AppCryptoConfig): string {
  const sortedKeys = [...(config.keys || [])].sort((a, b) => (a.kid < b.kid ? -1 : a.kid > b.kid ? 1 : 0));
  const lines = [
    'adsos-enc-manifest-v1',
    String(config.version ?? ADSOS_ENC_VERSION),
    String(config.active_kid || ''),
    String(config.mode || ''),
  ];
  for (const k of sortedKeys) {
    lines.push(`${k.kid}|${k.alg}|${k.pub}|${k.expires_at || ''}`);
  }
  return lines.join('\n');
}

export function selectActiveAppCryptoKey(config: AppCryptoConfig | null | undefined): AppCryptoKey | null {
  if (!config || !Array.isArray(config.keys)) return null;
  if (String(config.mode || 'off').trim().toLowerCase() === 'off') return null;
  const exact = config.keys.find(
    (k) => k.kid === config.active_kid && (k.alg === ADSOS_ENC_ALG_P256 || k.alg === ADSOS_ENC_ALG_X25519) && Boolean(k.pub),
  );
  if (exact) return exact;
  return config.keys.find((k) => (k.alg === ADSOS_ENC_ALG_P256 || k.alg === ADSOS_ENC_ALG_X25519) && Boolean(k.pub)) || null;
}

// --- Node `node:crypto` & WebCrypto Runtime Adapter ---

type NodeCryptoLike = typeof import('node:crypto');
let cachedNodeCrypto: NodeCryptoLike | null | undefined;

async function getNodeCrypto(): Promise<NodeCryptoLike | null> {
  if (cachedNodeCrypto !== undefined) return cachedNodeCrypto;
  try {
    const mod = await import('node:crypto');
    cachedNodeCrypto = mod;
    return mod;
  } catch {
    cachedNodeCrypto = null;
    return null;
  }
}

const ED25519_SPKI_PREFIX = hexToBytes('302a300506032b6570032100');
const X25519_SPKI_PREFIX = hexToBytes('302a300506032b656e032100');
const X25519_PKCS8_PREFIX = hexToBytes('302e020100300506032b656e04220420');

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const nc = await getNodeCrypto();
  if (nc) {
    return new Uint8Array(nc.createHash('sha256').update(data).digest());
  }
  const buf = await globalThis.crypto.subtle.digest('SHA-256', data as BufferSource);
  return new Uint8Array(buf);
}

async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const nc = await getNodeCrypto();
  if (nc) {
    return new Uint8Array(nc.createHmac('sha256', key).update(data).digest());
  }
  const k = await globalThis.crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign('HMAC', k, data as BufferSource);
  return new Uint8Array(sig);
}

async function hkdfExpandSha256(prk: Uint8Array, info: Uint8Array, length: number): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  let prev: Uint8Array = new Uint8Array(0);
  let off = 0;
  let counter = 1;
  while (off < length) {
    prev = await hmacSha256(prk, concatBytes(prev, info, new Uint8Array([counter++])));
    const take = Math.min(prev.length, length - off);
    out.set(prev.subarray(0, take), off);
    off += take;
  }
  return out;
}

export async function deriveCryptoMaterial(
  epkClientRaw: Uint8Array,
  spkServerRaw: Uint8Array,
  sharedZ: Uint8Array,
  nonceRaw: Uint8Array,
  kid: string,
  appId: string,
): Promise<DerivedCryptoMaterial> {
  const salt = await sha256(concatBytes(epkClientRaw, spkServerRaw, nonceRaw));
  const prk = await hmacSha256(salt, sharedZ);
  const reqMat = await hkdfExpandSha256(prk, utf8Bytes(`adsos4:app-enc:v1:req|${kid}|${appId}`), 44);
  const respMat = await hkdfExpandSha256(prk, utf8Bytes(`adsos4:app-enc:v1:resp|${kid}|${appId}`), 44);
  return {
    sharedZ,
    salt,
    prk,
    reqKey: reqMat.slice(0, 32),
    reqIv: reqMat.slice(32, 44),
    respKey: respMat.slice(0, 32),
    respIv: respMat.slice(32, 44),
  };
}

async function aesGcmEncrypt(
  key: Uint8Array,
  iv: Uint8Array,
  plaintext: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  const nc = await getNodeCrypto();
  if (nc) {
    const cipher = nc.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad);
    const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return concatBytes(new Uint8Array(enc), new Uint8Array(tag));
  }
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['encrypt']);
  const out = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    cryptoKey,
    plaintext as BufferSource,
  );
  return new Uint8Array(out);
}

async function aesGcmDecrypt(
  key: Uint8Array,
  iv: Uint8Array,
  ctWithTag: Uint8Array,
  aad: Uint8Array,
): Promise<Uint8Array> {
  if (ctWithTag.length < 16) throw new Error('Ciphertext shorter than 16-byte GCM tag');
  const nc = await getNodeCrypto();
  if (nc) {
    const ct = ctWithTag.subarray(0, ctWithTag.length - 16);
    const tag = ctWithTag.subarray(ctWithTag.length - 16);
    const decipher = nc.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return new Uint8Array(pt);
  }
  const cryptoKey = await globalThis.crypto.subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource, additionalData: aad as BufferSource, tagLength: 128 },
    cryptoKey,
    ctWithTag as BufferSource,
  );
  return new Uint8Array(pt);
}

async function computeEcdhP256(
  serverPubRaw65: Uint8Array,
  deterministicClientD32?: Uint8Array,
): Promise<{ epkRaw: Uint8Array; sharedZ: Uint8Array }> {
  if (serverPubRaw65.length !== 65 || serverPubRaw65[0] !== 0x04) {
    throw new Error('Expected 65-byte uncompressed P-256 server public key');
  }
  const nc = await getNodeCrypto();
  if (nc) {
    const ecdh = nc.createECDH('prime256v1');
    if (deterministicClientD32) {
      ecdh.setPrivateKey(deterministicClientD32);
    } else {
      ecdh.generateKeys();
    }
    const epkRaw = new Uint8Array(ecdh.getPublicKey(null, 'uncompressed'));
    const sharedZ = new Uint8Array(ecdh.computeSecret(serverPubRaw65));
    return { epkRaw, sharedZ };
  }
  if (deterministicClientD32) {
    throw new Error('Deterministic P-256 scalar import requires Node crypto runtime');
  }
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const epkRaw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', kp.publicKey));
  const peerKey = await globalThis.crypto.subtle.importKey(
    'raw',
    serverPubRaw65 as BufferSource,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const bits = await globalThis.crypto.subtle.deriveBits({ name: 'ECDH', public: peerKey }, kp.privateKey, 256);
  return { epkRaw, sharedZ: new Uint8Array(bits) };
}

async function computeEcdhX25519(
  serverPubRaw32: Uint8Array,
  deterministicSeed32?: Uint8Array,
): Promise<{ epkRaw: Uint8Array; sharedZ: Uint8Array }> {
  if (serverPubRaw32.length !== 32) {
    throw new Error('Expected 32-byte raw X25519 server public key');
  }
  const nc = await getNodeCrypto();
  if (!nc) {
    throw new Error('X25519 requires Node crypto or native security bridge');
  }
  const privKey = deterministicSeed32
    ? nc.createPrivateKey({
        key: Buffer.from(concatBytes(X25519_PKCS8_PREFIX, deterministicSeed32)),
        format: 'der',
        type: 'pkcs8',
      })
    : nc.generateKeyPairSync('x25519').privateKey;
  const pubSpki = nc.createPublicKey(privKey).export({ format: 'der', type: 'spki' });
  const epkRaw = new Uint8Array(pubSpki.subarray(pubSpki.length - 32));
  const peerKey = nc.createPublicKey({
    key: Buffer.from(concatBytes(X25519_SPKI_PREFIX, serverPubRaw32)),
    format: 'der',
    type: 'spki',
  });
  const sharedZ = new Uint8Array(nc.diffieHellman({ privateKey: privKey, publicKey: peerKey }));
  return { epkRaw, sharedZ };
}

export async function verifyKeyManifest(
  config: AppCryptoConfig,
  pinnedRootPubRaw: Uint8Array,
): Promise<boolean> {
  if (pinnedRootPubRaw.length !== 32) return false;
  if (String(config.manifest_sig_alg || '').toLowerCase() !== 'ed25519') return false;
  let sigBytes: Uint8Array;
  try {
    sigBytes = hexToBytes(config.manifest_sig || '');
  } catch {
    return false;
  }
  if (sigBytes.length !== 64) return false;
  const msg = utf8Bytes(buildCanonicalManifestString(config));
  const nc = await getNodeCrypto();
  if (nc) {
    const pubKey = nc.createPublicKey({
      key: Buffer.from(concatBytes(ED25519_SPKI_PREFIX, pinnedRootPubRaw)),
      format: 'der',
      type: 'spki',
    });
    return nc.verify(null, msg, pubKey, sigBytes);
  }
  if (globalThis.crypto?.subtle) {
    try {
      const pubKey = await globalThis.crypto.subtle.importKey(
        'raw',
        pinnedRootPubRaw as BufferSource,
        { name: 'Ed25519' },
        false,
        ['verify'],
      );
      return await globalThis.crypto.subtle.verify('Ed25519', pubKey, sigBytes as BufferSource, msg as BufferSource);
    } catch {
      return false;
    }
  }
  return false;
}

export async function sealRequestEnvelopeJs(opts: {
  plaintextUtf8: string;
  serverPubB64u: string;
  kid: string;
  alg?: string;
  brandId: string;
  appId: string;
  zoneId: string;
  sdkVer: string;
  httpMethod: string;
  httpPath: string;
  tsMs?: number;
  deterministicClientPrivateRaw?: Uint8Array;
  deterministicNonceRaw?: Uint8Array;
}): Promise<SealedRequestEnvelope> {
  const alg = opts.alg || ADSOS_ENC_ALG_P256;
  const serverPubRaw = base64UrlDecode(opts.serverPubB64u);
  let nonceRaw: Uint8Array;
  if (opts.deterministicNonceRaw) {
    nonceRaw = opts.deterministicNonceRaw;
  } else {
    nonceRaw = new Uint8Array(16);
    const nc = await getNodeCrypto();
    if (nc) {
      nonceRaw.set(nc.randomBytes(16));
    } else {
      globalThis.crypto.getRandomValues(nonceRaw);
    }
  }
  const nonceB64u = base64UrlEncode(nonceRaw);
  const { epkRaw, sharedZ } =
    alg === ADSOS_ENC_ALG_X25519
      ? await computeEcdhX25519(serverPubRaw, opts.deterministicClientPrivateRaw)
      : await computeEcdhP256(serverPubRaw, opts.deterministicClientPrivateRaw);

  const meta: RequestEnvelopeMeta = {
    kid: opts.kid,
    alg,
    brandId: opts.brandId,
    appId: opts.appId,
    zoneId: opts.zoneId,
    sdkVer: opts.sdkVer,
    tsMs: opts.tsMs ?? Date.now(),
    nonceB64u,
    httpMethod: String(opts.httpMethod || 'POST').toUpperCase(),
    httpPath: opts.httpPath,
  };
  const derived = await deriveCryptoMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, meta.kid, meta.appId);
  const aad = utf8Bytes(buildRequestAadString(meta));
  const ctWithTag = await aesGcmEncrypt(derived.reqKey, derived.reqIv, utf8Bytes(opts.plaintextUtf8), aad);

  const envelope: RequestWireEnvelope = {
    v: ADSOS_ENC_VERSION,
    alg: meta.alg,
    kid: meta.kid,
    brand_id: meta.brandId,
    app_id: meta.appId,
    zone_id: meta.zoneId,
    sdk_ver: meta.sdkVer,
    ts_ms: meta.tsMs,
    nonce: nonceB64u,
    epk: base64UrlEncode(epkRaw),
    ct: base64UrlEncode(ctWithTag),
  };

  const respKeyCopy = new Uint8Array(derived.respKey);
  const respIvCopy = new Uint8Array(derived.respIv);
  const session: CryptoSession = {
    kid: meta.kid,
    brandId: meta.brandId,
    appId: meta.appId,
    nonceB64u,
    respKey: respKeyCopy,
    respIv: respIvCopy,
    zeroize() {
      respKeyCopy.fill(0);
      respIvCopy.fill(0);
    },
  };
  return { envelope, session, derived };
}

export async function openResponseEnvelopeJs(
  envelope: ResponseWireEnvelope,
  session: CryptoSession,
  httpStatus: number,
): Promise<string> {
  if (envelope.v !== ADSOS_ENC_VERSION) throw new Error(`Unsupported adsos-enc version: ${envelope.v}`);
  if (envelope.kid !== session.kid) throw new Error('Response kid mismatch');
  if (envelope.nonce !== session.nonceB64u) throw new Error('Response nonce mismatch');
  const ctWithTag = base64UrlDecode(envelope.ct);
  const aad = utf8Bytes(buildResponseAadString(session.kid, session.brandId, session.appId, session.nonceB64u, httpStatus));
  const pt = await aesGcmDecrypt(session.respKey, session.respIv, ctWithTag, aad);
  return new TextDecoder().decode(pt);
}

export async function openRequestEnvelopeForTest(
  envelope: RequestWireEnvelope,
  serverPrivateRaw: Uint8Array,
  serverPubRaw: Uint8Array,
  httpMethod: string,
  httpPath: string,
): Promise<{ plaintextUtf8: string; derived: DerivedCryptoMaterial }> {
  const epkRaw = base64UrlDecode(envelope.epk);
  const nonceRaw = base64UrlDecode(envelope.nonce);
  const ctWithTag = base64UrlDecode(envelope.ct);

  const { sharedZ } =
    envelope.alg === ADSOS_ENC_ALG_X25519
      ? await computeEcdhX25519(epkRaw, serverPrivateRaw)
      : await computeEcdhP256(epkRaw, serverPrivateRaw);

  const derived = await deriveCryptoMaterial(epkRaw, serverPubRaw, sharedZ, nonceRaw, envelope.kid, envelope.app_id);
  const aad = utf8Bytes(
    buildRequestAadString({
      kid: envelope.kid,
      alg: envelope.alg,
      brandId: envelope.brand_id,
      appId: envelope.app_id,
      zoneId: envelope.zone_id,
      sdkVer: envelope.sdk_ver,
      tsMs: envelope.ts_ms,
      nonceB64u: envelope.nonce,
      httpMethod,
      httpPath,
    }),
  );
  const pt = await aesGcmDecrypt(derived.reqKey, derived.reqIv, ctWithTag, aad);
  return { plaintextUtf8: new TextDecoder().decode(pt), derived };
}

export async function sealResponseEnvelopeForTest(opts: {
  plaintextUtf8: string;
  derived: DerivedCryptoMaterial;
  kid: string;
  brandId: string;
  appId: string;
  nonceB64u: string;
  httpStatus: number;
}): Promise<ResponseWireEnvelope> {
  const aad = utf8Bytes(buildResponseAadString(opts.kid, opts.brandId, opts.appId, opts.nonceB64u, opts.httpStatus));
  const ctWithTag = await aesGcmEncrypt(opts.derived.respKey, opts.derived.respIv, utf8Bytes(opts.plaintextUtf8), aad);
  return {
    v: ADSOS_ENC_VERSION,
    kid: opts.kid,
    nonce: opts.nonceB64u,
    ct: base64UrlEncode(ctWithTag),
  };
}

/**
 * React Native TurboModule / NativeModules security bridge (`AdsosNativeSecurity`)
 * with transparent JS/Node/WebCrypto `adsos-enc-v1` implementation fallback.
 */
export class AdsosSecurityBridge {
  private readonly nativeModule: NativeSecurityModuleLike | null;

  constructor(nativeModule?: NativeSecurityModuleLike | null) {
    if (nativeModule !== undefined) {
      this.nativeModule = nativeModule;
    } else {
      const g = globalThis as Record<string, unknown>;
      const rnModules = (g.__turboModuleProxy
        ? (g.__turboModuleProxy as (name: string) => NativeSecurityModuleLike | null)('AdsosNativeSecurity')
        : null) || ((g.NativeModules as Record<string, NativeSecurityModuleLike> | undefined)?.AdsosNativeSecurity ?? null);
      this.nativeModule = rnModules;
    }
  }

  async collectMobileSignals(): Promise<MobileSignals | null> {
    if (this.nativeModule?.collectMobileSignals) {
      return this.nativeModule.collectMobileSignals();
    }
    return null;
  }

  async requestAttestation(args: {
    platform: string;
    publisherId: string;
    appId: string;
    nonce: string;
    requestHash?: string;
    phase?: string;
    keyId?: string;
  }): Promise<Record<string, unknown> | null> {
    if (this.nativeModule?.requestAttestation) {
      return this.nativeModule.requestAttestation({
        platform: args.platform,
        publisher_id: args.publisherId,
        app_id: args.appId,
        nonce: args.nonce,
        ...(args.requestHash ? { request_hash: args.requestHash } : {}),
        ...(args.phase ? { phase: args.phase } : {}),
        ...(args.keyId ? { key_id: args.keyId } : {}),
      });
    }
    return null;
  }

  async verifyKeyManifest(config: AppCryptoConfig, pinnedRootPubB64u: string): Promise<boolean> {
    if (this.nativeModule?.verifyKeyManifest) {
      return this.nativeModule.verifyKeyManifest({
        canonical_manifest: buildCanonicalManifestString(config),
        app_crypto: config,
        pinned_root_pub_b64u: pinnedRootPubB64u,
      });
    }
    return verifyKeyManifest(config, base64UrlDecode(pinnedRootPubB64u));
  }

  async sealRequest(opts: {
    plaintextUtf8: string;
    serverPubB64u: string;
    kid: string;
    alg?: string;
    brandId: string;
    appId: string;
    zoneId: string;
    sdkVer: string;
    httpMethod: string;
    httpPath: string;
    tsMs?: number;
  }): Promise<SealedRequestEnvelope> {
    if (this.nativeModule?.sealRequestEnvelope) {
      const nativeRes = await this.nativeModule.sealRequestEnvelope({
        plaintext: opts.plaintextUtf8,
        server_pub_b64u: opts.serverPubB64u,
        kid: opts.kid,
        alg: opts.alg || ADSOS_ENC_ALG_P256,
        brand_id: opts.brandId,
        app_id: opts.appId,
        zone_id: opts.zoneId,
        sdk_ver: opts.sdkVer,
        ts_ms: opts.tsMs ?? Date.now(),
        http_method: opts.httpMethod,
        http_path: opts.httpPath,
      });
      if (nativeRes?.envelope) {
        return {
          envelope: nativeRes.envelope,
          session: {
            kid: nativeRes.envelope.kid,
            brandId: nativeRes.envelope.brand_id,
            appId: nativeRes.envelope.app_id,
            nonceB64u: nativeRes.envelope.nonce,
            respKey: new Uint8Array(0),
            respIv: new Uint8Array(0),
            nativeSessionId: nativeRes.session_id || '',
            zeroize() {},
          },
        };
      }
    }
    return sealRequestEnvelopeJs(opts);
  }

  async openResponse(
    envelope: ResponseWireEnvelope,
    session: CryptoSession,
    httpStatus: number,
  ): Promise<string> {
    if (session.nativeSessionId && this.nativeModule?.openResponseEnvelope) {
      const opened = await this.nativeModule.openResponseEnvelope({
        envelope,
        session_id: session.nativeSessionId,
        http_status: httpStatus,
      });
      if (typeof opened === 'string') return opened;
    }
    return openResponseEnvelopeJs(envelope, session, httpStatus);
  }
}
