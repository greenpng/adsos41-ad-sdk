/* AdsOS 4.0 Built-in CMP — MIT License
 * WCAG 2.2 AA accessible, 10-language auto-localized Consent Management Platform
 * Supporting IAB TCF v2.2 (__tcfapi), IAB GPP v1 (__gpp), Google Consent Mode v2,
 * CCPA/CPRA + Global Privacy Control (GPC), and CN PIPL + separate Cross-Border consent.
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'adsos4_cmp_v1';
  var RECEIPT_STORAGE_KEY = 'adsos4_cmp_receipt_v1';
  var RECEIPT_PATH = '/v1/public/cmp/receipt';
  var VISITOR_DSAR_PATH = '/v1/public/privacy/visitor-dsar';
  var SUPPORTED_LOCALES = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko', 'es', 'pt', 'ru', 'de', 'fr'];

  var I18N = {
    'zh-CN': {
      title: '隐私与广告同意设置',
      desc: '我们和合作伙伴使用上下文及经您同意的数据来展示相关广告并防止欺诈。拒绝非必要项仍可获得上下文广告。',
      acceptAll: '全部同意',
      rejectAll: '全部拒绝',
      save: '保存设置',
      manage: '管理偏好',
      close: '关闭广告隐私设置',
      essentialLabel: '必要安全与上下文广告',
      personalizeLabel: '个性化广告与效果衡量 (TCF / Consent Mode v2)',
      piplLabel: '中国《个人信息保护法》(PIPL) 同意',
      piplCrossBorderLabel: '中国 PIPL 跨境传输单独同意（未勾选则仅提供上下文广告）',
      doNotSellLabel: '请勿出售或共享我的个人信息 (CCPA / GPC)',
      dsarTitle: '我的隐私回执与数据权利 (DSAR)',
      receiptLabel: '隐私同意回执 ID',
      receiptTokenLabel: 'DSAR 回执凭证 (Token)',
      receiptCredentialsTitle: '隐私回执 / DSAR 凭证',
      copyCredentials: '复制凭证',
      copiedCredentials: '已复制',
      receiptEmpty: '尚未生成回执（保存偏好后自动记录）',
      exportData: '导出我的数据',
      deleteData: '删除我的数据',
      dsarSubmitting: '正在提交隐私数据请求…',
      dsarSubmitted: '请求已提交',
      dsarFailed: '请求失败'
    },
    'zh-TW': {
      title: '隱私與廣告同意設定',
      desc: '我們與合作夥伴會使用上下文及經您同意的訊號提供相關廣告與防詐保護。拒絕非必要項目仍可顯示上下文廣告。',
      acceptAll: '全部同意',
      rejectAll: '全部拒絕',
      save: '儲存設定',
      manage: '管理偏好',
      close: '關閉隱私設定',
      essentialLabel: '必要安全與上下文廣告',
      personalizeLabel: '個人化廣告與成效評估 (TCF / Consent Mode v2)',
      piplLabel: 'PIPL 個人資訊處理同意',
      piplCrossBorderLabel: 'PIPL 跨境傳輸單獨同意',
      doNotSellLabel: '請勿出售或分享我的個人資訊 (CCPA / GPC)',
      dsarTitle: '我的隱私回執與資料權利 (DSAR)',
      receiptLabel: '隱私同意回執 ID',
      receiptTokenLabel: 'DSAR 回執憑證 (Token)',
      receiptCredentialsTitle: '隱私回執 / DSAR 憑證',
      copyCredentials: '複製憑證',
      copiedCredentials: '已複製',
      receiptEmpty: '尚未產生回執（儲存偏好後自動記錄）',
      exportData: '匯出我的資料',
      deleteData: '刪除我的資料',
      dsarSubmitting: '正在提交隱私資料請求…',
      dsarSubmitted: '請求已提交',
      dsarFailed: '請求失敗'
    },
    'en': {
      title: 'Privacy & Ad Consent Preferences',
      desc: 'We and our partners use contextual signals and, with your permission, consent signals to deliver relevant ads and prevent fraud. Rejecting non-essential consent still serves safe contextual ads.',
      acceptAll: 'Accept All',
      rejectAll: 'Reject All',
      save: 'Save Preferences',
      manage: 'Privacy Choices',
      close: 'Close privacy preferences dialog',
      essentialLabel: 'Essential Security & Contextual Ads',
      personalizeLabel: 'Personalized Ads & Measurement (TCF v2.2 / Consent Mode v2)',
      piplLabel: 'PIPL Personal Information Processing Consent',
      piplCrossBorderLabel: 'PIPL Separate Cross-Border Transfer Consent (contextual-only when unchecked)',
      doNotSellLabel: 'Do Not Sell or Share My Personal Information (CCPA / GPC)',
      dsarTitle: 'My Privacy Receipt & Data Rights (DSAR)',
      receiptLabel: 'Privacy Receipt ID',
      receiptTokenLabel: 'DSAR Receipt Token',
      receiptCredentialsTitle: 'Privacy Receipt / DSAR Credentials',
      copyCredentials: 'Copy Credentials',
      copiedCredentials: 'Copied',
      receiptEmpty: 'Not recorded yet (save preferences to generate a receipt)',
      exportData: 'Export My Data',
      deleteData: 'Delete My Data',
      dsarSubmitting: 'Submitting data rights request...',
      dsarSubmitted: 'Request submitted',
      dsarFailed: 'Request failed'
    },
    'ja': {
      title: 'プライバシーと広告の同意設定',
      desc: '当社およびパートナーはコンテキスト情報とお客様の同意に基づき広告配信と不正防止を行います。拒否した場合でも安全なコンテキスト広告のみ表示されます。',
      acceptAll: 'すべて許可',
      rejectAll: 'すべて拒否',
      save: '設定を保存',
      manage: '設定を管理',
      close: '設定ダイアログを閉じる',
      essentialLabel: '必須セキュリティ・コンテキスト広告',
      personalizeLabel: 'パーソナライズ広告と測定 (TCF / Consent Mode v2)',
      piplLabel: '個人情報処理の同意',
      piplCrossBorderLabel: '越境データ移転の個別同意',
      doNotSellLabel: '個人情報の販売・共有を拒否 (CCPA / GPC)',
      dsarTitle: 'プライバシー受領証とデータ権利 (DSAR)',
      receiptLabel: '同意受領 ID',
      receiptTokenLabel: 'DSAR 受領トークン',
      receiptCredentialsTitle: 'プライバシー受領証 / DSAR 認証情報',
      copyCredentials: '認証情報をコピー',
      copiedCredentials: 'コピーしました',
      receiptEmpty: '未記録（設定を保存すると生成されます）',
      exportData: 'データをエクスポート',
      deleteData: 'データを削除',
      dsarSubmitting: 'リクエストを送信中…',
      dsarSubmitted: 'リクエストを受け付けました',
      dsarFailed: 'リクエストに失敗しました'
    },
    'ko': {
      title: '개인정보 및 광고 동의 설정',
      desc: '당사와 파트너는 문맥 신호 및 사용자 동의를 바탕으로 관련 광고를 제공하고 부정 행위를 방지합니다. 거부 시 문맥 광고만 제공됩니다.',
      acceptAll: '모두 동의',
      rejectAll: '모두 거부',
      save: '설정 저장',
      manage: '설정 관리',
      close: '개인정보 설정 닫기',
      essentialLabel: '필수 보안 및 문맥 광고',
      personalizeLabel: '맞춤형 광고 및 성과 측정 (TCF / Consent Mode v2)',
      piplLabel: '개인정보 처리 동의',
      piplCrossBorderLabel: '국외 이전 별도 동의',
      doNotSellLabel: '개인정보 판매 또는 공유 거부 (CCPA / GPC)',
      dsarTitle: '내 개인정보 영수증 및 데이터 권리 (DSAR)',
      receiptLabel: '동의 영수증 ID',
      receiptTokenLabel: 'DSAR 영수증 토큰',
      receiptCredentialsTitle: '개인정보 영수증 / DSAR 자격 증명',
      copyCredentials: '자격 증명 복사',
      copiedCredentials: '복사됨',
      receiptEmpty: '아직 기록되지 않음 (설정 저장 시 생성)',
      exportData: '내 데이터 내보내기',
      deleteData: '내 데이터 삭제',
      dsarSubmitting: '요청을 제출하는 중…',
      dsarSubmitted: '요청이 접수되었습니다',
      dsarFailed: '요청에 실패했습니다'
    },
    'es': {
      title: 'Preferencias de Privacidad y Anuncios',
      desc: 'Usamos señales contextuales y, con su permiso, datos de consentimiento para mostrar anuncios relevantes y prevenir fraudes.',
      acceptAll: 'Aceptar todo',
      rejectAll: 'Rechazar todo',
      save: 'Guardar preferencias',
      manage: 'Gestionar opciones',
      close: 'Cerrar preferencias de privacidad',
      essentialLabel: 'Seguridad esencial y anuncios contextuales',
      personalizeLabel: 'Anuncios personalizados y medición (TCF / Consent Mode v2)',
      piplLabel: 'Consentimiento de tratamiento de datos (PIPL)',
      piplCrossBorderLabel: 'Consentimiento separado de transferencia transfronteriza',
      doNotSellLabel: 'No vender ni compartir mi información personal (CCPA / GPC)',
      dsarTitle: 'Mi Recibo de Privacidad y Derechos de Datos (DSAR)',
      receiptLabel: 'ID de recibo de privacidad',
      receiptTokenLabel: 'Token de recibo DSAR',
      receiptCredentialsTitle: 'Recibo de privacidad / Credenciales DSAR',
      copyCredentials: 'Copiar credenciales',
      copiedCredentials: 'Copiado',
      receiptEmpty: 'Aún no registrado (guarde sus preferencias para generarlo)',
      exportData: 'Exportar mis datos',
      deleteData: 'Eliminar mis datos',
      dsarSubmitting: 'Enviando solicitud...',
      dsarSubmitted: 'Solicitud enviada',
      dsarFailed: 'Error en la solicitud'
    },
    'pt': {
      title: 'Preferências de Privacidade e Anúncios',
      desc: 'Utilizamos sinais contextuais e, com a sua permissão, consentimento para exibir anúncios relevantes e prevenir fraudes.',
      acceptAll: 'Aceitar tudo',
      rejectAll: 'Rejeitar tudo',
      save: 'Salvar preferências',
      manage: 'Gerenciar opções',
      close: 'Fechar preferências de privacidade',
      essentialLabel: 'Segurança essencial e anúncios contextuais',
      personalizeLabel: 'Anúncios personalizados e medição (TCF / Consent Mode v2)',
      piplLabel: 'Consentimento de tratamento de dados (PIPL / LGPD)',
      piplCrossBorderLabel: 'Consentimento separado de transferência internacional',
      doNotSellLabel: 'Não vender nem compartilhar minhas informações pessoais (CCPA / GPC)',
      dsarTitle: 'Meu Recibo de Privacidade e Direitos de Dados (DSAR)',
      receiptLabel: 'ID do recibo de privacidade',
      receiptTokenLabel: 'Token do recibo DSAR',
      receiptCredentialsTitle: 'Recibo de privacidade / Credenciais DSAR',
      copyCredentials: 'Copiar credenciais',
      copiedCredentials: 'Copiado',
      receiptEmpty: 'Ainda não registrado (salve as preferências para gerar)',
      exportData: 'Exportar meus dados',
      deleteData: 'Excluir meus dados',
      dsarSubmitting: 'Enviando solicitação...',
      dsarSubmitted: 'Solicitação enviada',
      dsarFailed: 'Falha na solicitação'
    },
    'ru': {
      title: 'Настройки конфиденциальности и рекламы',
      desc: 'Мы используем контекстные сигналы и ваше согласие для показа релевантной рекламы и защиты от мошенничества.',
      acceptAll: 'Принять все',
      rejectAll: 'Отклонить все',
      save: 'Сохранить настройки',
      manage: 'Управление настройками',
      close: 'Закрыть настройки конфиденциальности',
      essentialLabel: 'Базовая безопасность и контекстная реклама',
      personalizeLabel: 'Персонализированная реклама и аналитика (TCF / Consent Mode v2)',
      piplLabel: 'Согласие на обработку персональных данных',
      piplCrossBorderLabel: 'Отдельное согласие на трансграничную передачу данных',
      doNotSellLabel: 'Не продавать и не передавать мои данные (CCPA / GPC)',
      dsarTitle: 'Моя квитанция конфиденциальности и права на данные (DSAR)',
      receiptLabel: 'ID квитанции согласия',
      receiptTokenLabel: 'Токен квитанции DSAR',
      receiptCredentialsTitle: 'Квитанция конфиденциальности / Учетные данные DSAR',
      copyCredentials: 'Скопировать данные',
      copiedCredentials: 'Скопировано',
      receiptEmpty: 'Еще не записано (сохраните настройки)',
      exportData: 'Экспортировать мои данные',
      deleteData: 'Удалить мои данные',
      dsarSubmitting: 'Отправка запроса...',
      dsarSubmitted: 'Запрос отправлен',
      dsarFailed: 'Ошибка запроса'
    },
    'de': {
      title: 'Datenschutz- und Anzeigeneinstellungen',
      desc: 'Wir verwenden kontextbezogene Signale und mit Ihrer Einwilligung Datenschutzsignale für relevante Werbung und Betrugsprävention.',
      acceptAll: 'Alle akzeptieren',
      rejectAll: 'Alle ablehnen',
      save: 'Einstellungen speichern',
      manage: 'Einstellungen verwalten',
      close: 'Datenschutzeinstellungen schließen',
      essentialLabel: 'Notwendige Sicherheit & kontextbezogene Werbung',
      personalizeLabel: 'Personalisierte Werbung & Messung (TCF v2.2 / Consent Mode v2)',
      piplLabel: 'Einwilligung zur Datenverarbeitung (PIPL)',
      piplCrossBorderLabel: 'Gesonderte Einwilligung zur grenzüberschreitenden Übertragung',
      doNotSellLabel: 'Meine Daten nicht verkaufen oder weitergeben (CCPA / GPC)',
      dsarTitle: 'Mein Datenschutzbeleg & Datenrechte (DSAR)',
      receiptLabel: 'Datenschutzbeleg-ID',
      receiptTokenLabel: 'DSAR-Beleg-Token',
      receiptCredentialsTitle: 'Datenschutzbeleg / DSAR-Zugangsdaten',
      copyCredentials: 'Zugangsdaten kopieren',
      copiedCredentials: 'Kopiert',
      receiptEmpty: 'Noch nicht gespeichert (Einstellungen zuerst speichern)',
      exportData: 'Meine Daten exportieren',
      deleteData: 'Meine Daten löschen',
      dsarSubmitting: 'Anfrage wird gesendet...',
      dsarSubmitted: 'Anfrage übermittelt',
      dsarFailed: 'Anfrage fehlgeschlagen'
    },
    'fr': {
      title: 'Préférences de confidentialité et publicités',
      desc: 'Nous utilisons des signaux contextuels et, avec votre accord, vos choix de confidentialité pour afficher des annonces pertinentes et prévenir la fraude.',
      acceptAll: 'Tout accepter',
      rejectAll: 'Tout refuser',
      save: 'Enregistrer mes choix',
      manage: 'Gérer mes choix',
      close: 'Fermer les préférences de confidentialité',
      essentialLabel: 'Sécurité essentielle et publicités contextuelles',
      personalizeLabel: 'Publicités personnalisées et mesure (TCF v2.2 / Consent Mode v2)',
      piplLabel: 'Consentement au traitement des données',
      piplCrossBorderLabel: 'Consentement distinct pour le transfert transfrontalier',
      doNotSellLabel: 'Ne pas vendre ni partager mes informations (CCPA / GPC)',
      dsarTitle: 'Mon Reçu de Confidentialité et Droits sur les Données (DSAR)',
      receiptLabel: 'ID du reçu de consentement',
      receiptTokenLabel: 'Jeton du reçu DSAR',
      receiptCredentialsTitle: 'Reçu de confidentialité / Identifiants DSAR',
      copyCredentials: 'Copier les identifiants',
      copiedCredentials: 'Copié',
      receiptEmpty: 'Non enregistré (enregistrez vos choix d’abord)',
      exportData: 'Exporter mes données',
      deleteData: 'Supprimer mes données',
      dsarSubmitting: 'Envoi de la demande...',
      dsarSubmitted: 'Demande envoyée',
      dsarFailed: 'Échec de la demande'
    }
  };

  function detectLocale(preferred) {
    var raw = preferred && preferred !== 'auto'
      ? preferred
      : (typeof navigator !== 'undefined' && navigator.language) ||
        (typeof document !== 'undefined' && document.documentElement && document.documentElement.lang) ||
        'en';
    var low = String(raw || 'en').trim().toLowerCase().replace(/_/g, '-');
    if (low.indexOf('zh-tw') === 0 || low.indexOf('zh-hk') === 0 || low.indexOf('zh-hant') === 0) return 'zh-TW';
    if (low.indexOf('zh') === 0) return 'zh-CN';
    var short = low.split('-')[0];
    for (var i = 0; i < SUPPORTED_LOCALES.length; i++) {
      if (SUPPORTED_LOCALES[i].toLowerCase() === short) return SUPPORTED_LOCALES[i];
    }
    return 'en';
  }

  function hasGPC() {
    return typeof navigator !== 'undefined' && navigator.globalPrivacyControl === true;
  }

  function defaultState(opts) {
    var gpc = hasGPC();
    return {
      version: 1,
      decided: false,
      region: (opts && opts.region) || 'NONE',
      personalized: !gpc && Boolean(opts && opts.defaultGranted),
      piplConsent: !gpc && Boolean(opts && opts.defaultGranted),
      piplCrossBorderConsent: false,
      doNotSell: gpc,
      gpc: gpc,
      tcf: '',
      gpp: '',
      gppSid: '',
      receiptId: '',
      receiptToken: '',
      receipt: null,
      updatedAt: 0
    };
  }

  function loadStoredState(opts) {
    var base = defaultState(opts);
    try {
      if (typeof localStorage !== 'undefined') {
        var raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            base = Object.assign(base, parsed);
          }
        }
        var rawReceipt = localStorage.getItem(RECEIPT_STORAGE_KEY);
        if (rawReceipt) {
          var parsedReceipt = JSON.parse(rawReceipt);
          if (parsedReceipt && typeof parsedReceipt === 'object') {
            base.receipt = parsedReceipt;
            if (!base.receiptId && (parsedReceipt.receipt_id || parsedReceipt.receiptId)) {
              base.receiptId = String(parsedReceipt.receipt_id || parsedReceipt.receiptId);
            }
            if (!base.receiptToken && (parsedReceipt.receipt_token || parsedReceipt.receiptToken)) {
              base.receiptToken = String(parsedReceipt.receipt_token || parsedReceipt.receiptToken);
            }
          }
        }
      }
    } catch (_) {}
    if (hasGPC()) {
      base.gpc = true;
      base.doNotSell = true;
      base.personalized = false;
      base.piplCrossBorderConsent = false;
    }
    return base;
  }

  function saveStoredState(state) {
    state.updatedAt = Date.now();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        if (state.receipt || state.receiptId) {
          var receiptObj = Object.assign({}, state.receipt || {
            receipt_id: state.receiptId || '',
            recorded_at: state.updatedAt
          });
          if (state.receiptToken && !receiptObj.receipt_token) {
            receiptObj.receipt_token = state.receiptToken;
          }
          localStorage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify(receiptObj));
        }
      }
    } catch (_) {}
  }

  function buildEndpointUrl(endpoint, targetPath) {
    var tp = String(targetPath || '');
    if (/^https?:\/\//i.test(tp)) return tp;
    var normPath = tp.charAt(0) === '/' ? tp : ('/' + tp);
    var ep = String(endpoint || '').trim();
    if (!ep) return normPath;
    var qIdx = ep.indexOf('?');
    if (qIdx >= 0) {
      var basePart = ep.slice(0, qIdx);
      var queryPart = ep.slice(qIdx + 1);
      if (/(?:^|&)path(?:=|$|&)/.test(queryPart)) {
        var parts = queryPart.split('&').filter(function (p) {
          return p && p !== 'path' && p.indexOf('path=') !== 0;
        });
        parts.push('path=' + encodeURIComponent(normPath).replace(/%2F/g, '/'));
        return basePart + '?' + parts.join('&');
      }
    }
    return ep.replace(/\/+$/, '') + normPath;
  }

  var state = loadStoredState({});
  var cmpConfig = {
    endpoint: '',
    dsarEndpoint: '',
    brandId: '',
    siteId: '',
    zoneId: '',
    visitorId: '',
    visitorSig: '',
    cmpVendor: 'adsos_cmp',
    fetchImpl: null
  };
  var listenersTCF = [];
  var listenersGPP = [];
  var listenerIdSeq = 1;
  var receiptReqSeq = 0;
  var activeReceiptAbort = null;
  var currentLocale = 'en';
  var dialogHost = null;
  var lastFocused = null;

  function buildConsentSignal(st) {
    var s = st || state;
    var gpc = Boolean(s.gpc || hasGPC());
    var allowPers = !gpc && Boolean(s.personalized) && !s.doNotSell;
    var modeV2 = {
      ad_storage: allowPers ? 'granted' : 'denied',
      ad_user_data: allowPers ? 'granted' : 'denied',
      ad_personalization: allowPers ? 'granted' : 'denied',
      analytics_storage: allowPers ? 'granted' : 'denied'
    };
    return {
      region: s.region || 'NONE',
      tcf: s.tcf || undefined,
      gpp: s.gpp || undefined,
      gppSid: s.gppSid || undefined,
      ccpa: s.doNotSell ? '1YYN' : '1YNN',
      gpc: gpc,
      consentModeV2: modeV2,
      piplConsent: Boolean(s.piplConsent),
      piplCrossBorderConsent: Boolean(s.piplCrossBorderConsent)
    };
  }

  function syncDataLayer(sig) {
    if (typeof root !== 'undefined') {
      root.dataLayer = root.dataLayer || [];
      root.dataLayer.push({
        event: 'adsos_consent_update',
        adsos_consent: sig.consentModeV2
      });
    }
  }

  function buildTCData() {
    var gpc = Boolean(state.gpc || hasGPC());
    var pers = !gpc && Boolean(state.personalized) && !state.doNotSell;
    return {
      tcString: state.tcf || '',
      cmpId: 404,
      cmpVersion: 4,
      gdprApplies: state.region === 'GDPR',
      tcfPolicyVersion: 4,
      cmpStatus: 'loaded',
      eventStatus: state.decided ? 'useractioncomplete' : 'cmpuishown',
      purpose: {
        consents: { 1: pers, 2: true, 3: pers, 4: pers, 7: pers },
        legitimateInterests: { 2: true, 7: true }
      }
    };
  }

  function buildGPPData() {
    var gppStr = String(state.gpp || '').trim();
    var validSids = gppStr && state.gppSid
      ? String(state.gppSid).split(',').map(Number).filter(function (n) { return Number.isFinite(n) && n > 0; })
      : [];
    return {
      gppVersion: '1.1',
      cmpStatus: 'loaded',
      cmpDisplayStatus: state.decided ? 'hidden' : 'visible',
      signalStatus: state.decided ? 'ready' : 'not ready',
      supportedAPIs: ['2:tcfeuv2', '6:uspv1', '7:usnat'],
      gppString: gppStr,
      applicableSections: validSids.length ? validSids : [-1]
    };
  }

  function getConsentPayload() {
    var sig = buildConsentSignal(state);
    var cmode = (state.receipt && state.receipt.consent_mode) || (sig.consentModeV2 && sig.consentModeV2.ad_personalization === 'granted' ? 'personalized' : (state.decided ? 'denied' : 'contextual_only'));
    return {
      consent: sig,
      receipt_id: state.receiptId || '',
      receipt_token: state.receiptToken || '',
      receipt: state.receipt || null,
      decided: Boolean(state.decided),
      brand_id: cmpConfig.brandId || '',
      site_id: cmpConfig.siteId || '',
      zone_id: cmpConfig.zoneId || '',
      consent_mode: cmode,
      mode: cmode === 'personalized' ? 'personalized' : 'contextual_only',
      updated_at: state.updatedAt || 0
    };
  }

  function buildPurposesMap(sig) {
    var pers = Boolean(sig && sig.consentModeV2 && sig.consentModeV2.ad_personalization === 'granted');
    return {
      '1': pers,
      '2': true,
      '3': pers,
      '4': pers,
      '7': pers,
      personalized: pers,
      pipl_consent: Boolean(sig && sig.piplConsent),
      pipl_cross_border: Boolean(sig && sig.piplCrossBorderConsent)
    };
  }

  function postCmpReceipt(opts) {
    var o = opts && typeof opts === 'object' && typeof opts.preventDefault !== 'function' ? opts : {};
    var ep = String(o.endpoint || cmpConfig.endpoint || '').trim();
    var fetchFn = o.fetchImpl || cmpConfig.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var brandId = String(o.brandId || o.brand_id || cmpConfig.brandId || '').trim();
    var cmpVendor = String(o.cmpVendor || o.cmp_vendor || cmpConfig.cmpVendor || 'adsos_cmp').trim();
    var visitorId = String(o.visitorId || o.visitor_id || o.userKey || o.user_key || cmpConfig.visitorId || '').trim();
    var visitorSig = String(o.visitorSig || o.visitor_sig || cmpConfig.visitorSig || '').trim();
    var sig = buildConsentSignal(state);
    var mode = o.consent_mode || o.consentMode || (sig.consentModeV2 && sig.consentModeV2.ad_personalization === 'granted' ? 'personalized' : (state.decided ? 'denied' : 'contextual_only'));
    var purposes = (o.purposes && typeof o.purposes === 'object') ? o.purposes : buildPurposesMap(sig);
    var payload = {
      site_id: String(o.siteId || o.site_id || cmpConfig.siteId || ''),
      zone_id: String(o.zoneId || o.zone_id || cmpConfig.zoneId || ''),
      cmp_vendor: cmpVendor,
      consent_mode: mode,
      region: sig.region || 'NONE',
      tcf: sig.tcf || '',
      gpp: sig.gpp || '',
      gpp_sid: sig.gppSid || '',
      ccpa: sig.ccpa || '',
      gpc: Boolean(sig.gpc),
      consent_mode_v2: sig.consentModeV2,
      pipl_consent: Boolean(sig.piplConsent),
      pipl_cross_border_consent: Boolean(sig.piplCrossBorderConsent),
      purposes: purposes
    };
    if (brandId) payload.brand_id = brandId;
    if (visitorId) payload.visitor_id = visitorId;
    if (visitorSig) payload.visitor_sig = visitorSig;
    var existingReceiptId = String(o.receipt_id || o.receiptId || '').trim();
    var existingReceiptToken = String(o.receipt_token || o.receiptToken || '').trim();
    if (!existingReceiptId && state.receiptId && state.receiptToken) {
      existingReceiptId = String(state.receiptId).trim();
      existingReceiptToken = String(state.receiptToken).trim();
    }
    if (existingReceiptId && existingReceiptToken) {
      payload.receipt_id = existingReceiptId;
      payload.receipt_token = existingReceiptToken;
    }

    // D02: Monotonic sequence counter + AbortController prevent out-of-order responses
    // from clobbering newer consent state, receiptId, receiptToken, or localStorage.
    var seq = ++receiptReqSeq;
    if (activeReceiptAbort && typeof activeReceiptAbort.abort === 'function') {
      try { activeReceiptAbort.abort(); } catch (_) {}
      activeReceiptAbort = null;
    }
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    if (ctrl) {
      activeReceiptAbort = ctrl;
    }

    var localReceipt = {
      receipt_id: state.receiptId || ('cmp_local_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8)),
      receipt_token: state.receiptToken || '',
      brand_id: brandId,
      cmp_vendor: cmpVendor,
      consent_mode: mode,
      region: payload.region,
      purposes: purposes,
      recorded_at: Date.now()
    };
    state.receiptId = localReceipt.receipt_id;
    state.receipt = localReceipt;
    saveStoredState(state);

    if (!ep || !fetchFn) {
      return Promise.resolve({ ok: true, local: true, receipt_id: state.receiptId, receipt_token: state.receiptToken || '', receipt: state.receipt });
    }
    var headers = { 'Content-Type': 'application/json' };
    if (brandId) headers['X-AdsOS-Brand-ID'] = brandId;
    var fetchOpts = {
      method: 'POST',
      headers: headers,
      keepalive: true,
      body: JSON.stringify(payload)
    };
    if (ctrl && ctrl.signal) {
      fetchOpts.signal = ctrl.signal;
    }
    return fetchFn(buildEndpointUrl(ep, RECEIPT_PATH), fetchOpts).then(function (resp) {
      return resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (_) {}
        if (seq !== receiptReqSeq) {
          return { ok: Boolean(resp.ok), stale: true, status: resp.status, data: data, receipt_id: state.receiptId, receipt_token: state.receiptToken || '' };
        }
        if (activeReceiptAbort === ctrl) {
          activeReceiptAbort = null;
        }
        if (resp.ok && data && (data.receipt_id || data.receiptId)) {
          state.receiptId = String(data.receipt_id || data.receiptId);
          if (data.receipt_token || data.receiptToken) {
            state.receiptToken = String(data.receipt_token || data.receiptToken);
          }
          state.receipt = Object.assign({}, localReceipt, data, {
            receipt_id: state.receiptId,
            receipt_token: state.receiptToken || ''
          });
          saveStoredState(state);
          refreshOpenModalReceiptUI();
          dispatchCmpUpdatedEvent();
        }
        return { ok: Boolean(resp.ok), status: resp.status, data: data, receipt_id: state.receiptId, receipt_token: state.receiptToken || '' };
      });
    }).catch(function (err) {
      if (seq !== receiptReqSeq) {
        return { ok: false, stale: true, aborted: true, error: String(err && err.message ? err.message : err), receipt_id: state.receiptId };
      }
      if (activeReceiptAbort === ctrl) {
        activeReceiptAbort = null;
      }
      return { ok: false, error: String(err && err.message ? err.message : err), receipt_id: state.receiptId };
    });
  }

  function submitVisitorDsar(opts) {
    var o = opts || {};
    var ep = String(o.dsarEndpoint || o.dsar_endpoint || cmpConfig.dsarEndpoint || o.endpoint || cmpConfig.endpoint || '').trim();
    var fetchFn = o.fetchImpl || cmpConfig.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    var rawAction = String(o.action || o.requestType || o.request_type || 'export').toLowerCase().trim();
    var reqType = (rawAction === 'erase' || rawAction === 'erasure') ? 'delete' : rawAction;
    if (reqType !== 'export' && reqType !== 'delete') {
      return Promise.resolve({ ok: false, error: 'invalid_request_type' });
    }
    if (!ep || !fetchFn) {
      return Promise.resolve({ ok: false, error: 'transport_unavailable' });
    }
    var brandId = String(o.brandId || o.brand_id || cmpConfig.brandId || '').trim();
    var cmpReceiptId = String(o.cmpReceiptId || o.cmp_receipt_id || state.receiptId || '').trim();
    var cmpReceiptToken = String(o.receiptToken || o.receipt_token || state.receiptToken || '').trim();
    var payload = {
      request_type: reqType,
      cmp_receipt_id: cmpReceiptId
    };
    if (cmpReceiptToken) payload.receipt_token = cmpReceiptToken;
    if (brandId) payload.brand_id = brandId;
    if (o.visitorToken || o.visitor_token) payload.visitor_token = String(o.visitorToken || o.visitor_token);
    if (o.visitorSig || o.visitor_sig) payload.visitor_sig = String(o.visitorSig || o.visitor_sig);
    if (o.visitorKey || o.visitor_key) payload.visitor_key = String(o.visitorKey || o.visitor_key);
    if (o.visitorKeyHash || o.visitor_key_hash) payload.visitor_key_hash = String(o.visitorKeyHash || o.visitor_key_hash);
    var headers = { 'Content-Type': 'application/json' };
    if (brandId) headers['X-AdsOS-Brand-ID'] = brandId;
    return fetchFn(buildEndpointUrl(ep, VISITOR_DSAR_PATH), {
      method: 'POST',
      headers: headers,
      keepalive: true,
      body: JSON.stringify(payload)
    }).then(function (resp) {
      return resp.text().then(function (txt) {
        var data = null;
        try { data = txt ? JSON.parse(txt) : null; } catch (_) {}
        return { ok: Boolean(resp.ok), status: resp.status, data: data };
      });
    }).catch(function (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    });
  }

  function dispatchCmpUpdatedEvent() {
    var payload = getConsentPayload();
    var ev = null;
    if (typeof CustomEvent === 'function') {
      ev = new CustomEvent('adsos:cmp:updated', { detail: payload });
    } else {
      ev = { type: 'adsos:cmp:updated', detail: payload };
    }
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function') {
      try { document.dispatchEvent(ev); } catch (_) {}
    }
    if (typeof root !== 'undefined' && (typeof document === 'undefined' || root !== document) && typeof root.dispatchEvent === 'function') {
      try { root.dispatchEvent(ev); } catch (_) {}
    }
  }

  function notifyListeners() {
    var tc = buildTCData();
    var gpp = buildGPPData();
    var sig = buildConsentSignal(state);
    syncDataLayer(sig);
    listenersTCF.forEach(function (entry) {
      try { entry.cb(tc, true); } catch (_) {}
    });
    listenersGPP.forEach(function (entry) {
      try { entry.cb({ eventName: 'signalStatus', data: gpp.signalStatus, pingData: gpp }, true); } catch (_) {}
    });
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      document.dispatchEvent(new CustomEvent('adsos:consent', { detail: sig }));
    }
    dispatchCmpUpdatedEvent();
  }

  function installAPIs() {
    if (typeof root === 'undefined') return;
    if (typeof root.__tcfapi !== 'function') {
      root.__tcfapi = function (cmd, ver, cb) {
        if (typeof cb !== 'function') return;
        if (cmd === 'ping') {
          cb({ gdprApplies: state.region === 'GDPR', cmpLoaded: true, cmpStatus: 'loaded', tcfPolicyVersion: 4, cmpId: 404, cmpVersion: 4 }, true);
        } else if (cmd === 'getTCData') {
          cb(buildTCData(), true);
        } else if (cmd === 'addEventListener') {
          var id = listenerIdSeq++;
          listenersTCF.push({ id: id, cb: cb });
          var d = buildTCData();
          d.listenerId = id;
          cb(d, true);
        } else if (cmd === 'removeEventListener') {
          listenersTCF = listenersTCF.filter(function (x) { return x.id !== ver; });
          cb(true);
        }
      };
    }
    if (typeof root.__gpp !== 'function') {
      root.__gpp = function (cmd, cb, param) {
        if (typeof cb !== 'function') return;
        if (cmd === 'ping') {
          cb(buildGPPData(), true);
        } else if (cmd === 'getGPPData') {
          cb(buildGPPData(), true);
        } else if (cmd === 'addEventListener') {
          var id = listenerIdSeq++;
          listenersGPP.push({ id: id, cb: cb });
          cb({ eventName: 'sectionChange', listenerId: id, data: buildGPPData(), pingData: buildGPPData() }, true);
        } else if (cmd === 'removeEventListener') {
          listenersGPP = listenersGPP.filter(function (x) { return x.id !== param; });
          cb(true, true);
        }
      };
    }
  }

  function getReceiptCredentials() {
    var rId = String(state.receiptId || '').trim();
    var rTok = String(state.receiptToken || '').trim();
    if ((!rId || !rTok) && typeof localStorage !== 'undefined') {
      try {
        var rr = localStorage.getItem(RECEIPT_STORAGE_KEY);
        if (rr) {
          var parsedRR = JSON.parse(rr);
          if (parsedRR && typeof parsedRR === 'object') {
            if (!rId && (parsedRR.receipt_id || parsedRR.receiptId)) {
              rId = String(parsedRR.receipt_id || parsedRR.receiptId).trim();
              state.receiptId = rId;
            }
            if (!rTok && (parsedRR.receipt_token || parsedRR.receiptToken)) {
              rTok = String(parsedRR.receipt_token || parsedRR.receiptToken).trim();
              state.receiptToken = rTok;
            }
          }
        }
      } catch (_) {}
    }
    return {
      receipt_id: rId,
      receipt_token: rTok
    };
  }

  function refreshOpenModalReceiptUI() {
    if (!dialogHost || typeof dialogHost.querySelector !== 'function') return;
    var creds = getReceiptCredentials();
    var t = I18N[currentLocale] || I18N.en;
    var idEl = dialogHost.querySelector('#adsos4-cmp-receipt-id');
    if (idEl) {
      idEl.setAttribute('data-adsos-cmp-receipt-id', creds.receipt_id);
      idEl.textContent = (t.receiptLabel || I18N.en.receiptLabel) + ': ' + (creds.receipt_id || (t.receiptEmpty || I18N.en.receiptEmpty));
    }
    var credRow = dialogHost.querySelector('#adsos4-cmp-receipt-credentials');
    if (credRow) {
      credRow.setAttribute('data-adsos-cmp-receipt-id', creds.receipt_id);
      credRow.setAttribute('data-adsos-cmp-receipt-token', creds.receipt_token);
    }
    var tokEl = dialogHost.querySelector('#adsos4-cmp-receipt-token');
    if (tokEl) {
      tokEl.setAttribute('data-adsos-cmp-receipt-token', creds.receipt_token);
      tokEl.textContent = (t.receiptTokenLabel || I18N.en.receiptTokenLabel) + ': ' + (creds.receipt_token || (t.receiptEmpty || I18N.en.receiptEmpty));
    }
  }

  function closeModal() {
    if (dialogHost && dialogHost.parentNode) {
      dialogHost.parentNode.removeChild(dialogHost);
    }
    dialogHost = null;
    if (lastFocused && typeof lastFocused.focus === 'function') {
      try { lastFocused.focus(); } catch (_) {}
    }
    lastFocused = null;
  }

  function acceptAll(opts) {
    var isPlainOpts = opts && typeof opts === 'object' && typeof opts.preventDefault !== 'function';
    state.decided = true;
    state.personalized = !hasGPC();
    state.piplConsent = !hasGPC();
    state.piplCrossBorderConsent = !hasGPC();
    state.doNotSell = hasGPC();
    saveStoredState(state);
    var reqOpts = Object.assign({}, isPlainOpts ? opts : {});
    if (!reqOpts.consent_mode && !reqOpts.consentMode) {
      reqOpts.consent_mode = state.personalized ? 'personalized' : 'denied';
    }
    void postCmpReceipt(reqOpts);
    notifyListeners();
    closeModal();
    return buildConsentSignal(state);
  }

  function rejectAll(opts) {
    var isPlainOpts = opts && typeof opts === 'object' && typeof opts.preventDefault !== 'function';
    var wasPersonalized = Boolean(state.decided && (state.personalized || state.piplConsent));
    state.decided = true;
    state.personalized = false;
    state.piplConsent = false;
    state.piplCrossBorderConsent = false;
    state.doNotSell = true;
    saveStoredState(state);
    var reqOpts = Object.assign({}, isPlainOpts ? opts : {});
    if (!reqOpts.consent_mode && !reqOpts.consentMode) {
      reqOpts.consent_mode = wasPersonalized ? 'withdrawn' : 'denied';
    }
    void postCmpReceipt(reqOpts);
    notifyListeners();
    closeModal();
    return buildConsentSignal(state);
  }

  function savePreferences(prefs, opts) {
    var isPlainOpts = opts && typeof opts === 'object' && typeof opts.preventDefault !== 'function';
    var wasPersonalized = Boolean(state.decided && (state.personalized || state.piplConsent));
    if (prefs && typeof prefs === 'object') {
      if (prefs.personalized !== undefined) state.personalized = Boolean(prefs.personalized) && !hasGPC();
      if (prefs.piplConsent !== undefined) state.piplConsent = Boolean(prefs.piplConsent) && !hasGPC();
      if (prefs.piplCrossBorderConsent !== undefined) state.piplCrossBorderConsent = Boolean(prefs.piplCrossBorderConsent) && !hasGPC();
      if (prefs.doNotSell !== undefined) state.doNotSell = Boolean(prefs.doNotSell) || hasGPC();
      if (prefs.region) state.region = String(prefs.region);
      if (prefs.tcf !== undefined) state.tcf = String(prefs.tcf || '');
      if (prefs.gpp !== undefined) state.gpp = String(prefs.gpp || '');
      if (prefs.gppSid !== undefined) state.gppSid = String(prefs.gppSid || '');
    }
    state.decided = true;
    saveStoredState(state);
    var reqOpts = Object.assign({}, isPlainOpts ? opts : {});
    if (!reqOpts.consent_mode && !reqOpts.consentMode) {
      var nowPersonalized = Boolean(!hasGPC() && state.personalized && !state.doNotSell);
      reqOpts.consent_mode = nowPersonalized ? 'personalized' : (wasPersonalized ? 'withdrawn' : 'denied');
    }
    void postCmpReceipt(reqOpts);
    notifyListeners();
    closeModal();
    return buildConsentSignal(state);
  }

  function open(opts) {
    if (typeof document === 'undefined' || !document.body) return;
    closeModal();
    currentLocale = detectLocale((opts && opts.locale) || currentLocale);
    var t = I18N[currentLocale] || I18N.en;
    lastFocused = document.activeElement;

    var host = document.createElement('div');
    host.id = 'adsos4-cmp-dialog-host';
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-labelledby', 'adsos4-cmp-title');
    host.setAttribute('aria-describedby', 'adsos4-cmp-desc');
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,0.68);display:flex;align-items:center;justify-content:center;padding:16px;font-family:system-ui,-apple-system,sans-serif;';

    var styleEl = document.createElement('style');
    styleEl.textContent = '#adsos4-cmp-card :focus-visible{outline:3px solid #1d4ed8;outline-offset:2px;} .adsos4-cmp-btn{min-width:112px;min-height:44px;padding:10px 16px;font-size:14px;font-weight:600;border-radius:8px;cursor:pointer;border:2px solid #0f172a;}';

    var card = document.createElement('div');
    card.id = 'adsos4-cmp-card';
    card.style.cssText = 'background:#ffffff;color:#0f172a;max-width:520px;width:100%;border-radius:12px;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,0.35);line-height:1.5;';

    var h2 = document.createElement('h2');
    h2.id = 'adsos4-cmp-title';
    h2.style.cssText = 'margin:0 0 8px 0;font-size:18px;font-weight:700;color:#0f172a;';
    h2.textContent = t.title;

    var p = document.createElement('p');
    p.id = 'adsos4-cmp-desc';
    p.style.cssText = 'margin:0 0 14px 0;font-size:14px;color:#1e293b;';
    p.textContent = t.desc;

    var form = document.createElement('div');
    form.style.cssText = 'display:flex;flex-direction:column;gap:10px;margin-bottom:16px;';

    function mkToggle(id, label, checked, disabled) {
      var wrap = document.createElement('label');
      wrap.htmlFor = id;
      wrap.style.cssText = 'display:flex;align-items:center;gap:10px;font-size:13px;color:#0f172a;min-height:28px;';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = id;
      cb.checked = Boolean(checked);
      cb.disabled = Boolean(disabled);
      cb.style.cssText = 'width:20px;height:20px;accent-color:#1d4ed8;';
      var span = document.createElement('span');
      span.textContent = label;
      wrap.appendChild(cb);
      wrap.appendChild(span);
      return { wrap: wrap, cb: cb };
    }

    var tEss = mkToggle('adsos4-cmp-ess', t.essentialLabel, true, true);
    var tPers = mkToggle('adsos4-cmp-pers', t.personalizeLabel, state.personalized, false);
    var tPipl = mkToggle('adsos4-cmp-pipl', t.piplLabel, state.piplConsent, false);
    var tCb = mkToggle('adsos4-cmp-pipl-cb', t.piplCrossBorderLabel, state.piplCrossBorderConsent, false);
    var tDns = mkToggle('adsos4-cmp-dns', t.doNotSellLabel, state.doNotSell, false);

    form.appendChild(tEss.wrap);
    form.appendChild(tPers.wrap);
    form.appendChild(tPipl.wrap);
    form.appendChild(tCb.wrap);
    form.appendChild(tDns.wrap);

    var btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:10px;justify-content:flex-end;';

    var btnReject = document.createElement('button');
    btnReject.type = 'button';
    btnReject.className = 'adsos4-cmp-btn';
    btnReject.style.cssText += 'background:#ffffff;color:#0f172a;';
    btnReject.textContent = t.rejectAll;
    btnReject.onclick = rejectAll;

    var btnSave = document.createElement('button');
    btnSave.type = 'button';
    btnSave.className = 'adsos4-cmp-btn';
    btnSave.style.cssText += 'background:#e2e8f0;color:#0f172a;border-color:#475569;';
    btnSave.textContent = t.save;
    btnSave.onclick = function () {
      savePreferences({
        personalized: tPers.cb.checked,
        piplConsent: tPipl.cb.checked,
        piplCrossBorderConsent: tCb.cb.checked,
        doNotSell: tDns.cb.checked
      });
    };

    var btnAccept = document.createElement('button');
    btnAccept.type = 'button';
    btnAccept.className = 'adsos4-cmp-btn';
    btnAccept.style.cssText += 'background:#1d4ed8;color:#ffffff;border-color:#1e40af;';
    btnAccept.textContent = t.acceptAll;
    btnAccept.onclick = acceptAll;

    btnRow.appendChild(btnReject);
    btnRow.appendChild(btnSave);
    btnRow.appendChild(btnAccept);

    // Refresh receipt ID & receipt token from localStorage if present.
    var storedCreds = getReceiptCredentials();
    var storedReceiptId = storedCreds.receipt_id;
    var storedReceiptToken = storedCreds.receipt_token;

    var dsarSection = document.createElement('section');
    dsarSection.id = 'adsos4-cmp-dsar-section';
    dsarSection.setAttribute('data-adsos-dsar-section', '1');
    dsarSection.setAttribute('aria-labelledby', 'adsos4-cmp-dsar-title');
    dsarSection.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid #e2e8f0;display:flex;flex-direction:column;gap:8px;';

    var dsarHeading = document.createElement('h3');
    dsarHeading.id = 'adsos4-cmp-dsar-title';
    dsarHeading.style.cssText = 'margin:0;font-size:14px;font-weight:700;color:#0f172a;';
    dsarHeading.textContent = t.dsarTitle || I18N.en.dsarTitle;

    var credentialsBox = document.createElement('div');
    credentialsBox.id = 'adsos4-cmp-receipt-credentials';
    credentialsBox.setAttribute('data-adsos-cmp-receipt-credentials', '1');
    credentialsBox.setAttribute('data-adsos-cmp-receipt-id', storedReceiptId);
    credentialsBox.setAttribute('data-adsos-cmp-receipt-token', storedReceiptToken);
    credentialsBox.style.cssText = 'font-size:12px;color:#334155;background:#f8fafc;border:1px solid #e2e8f0;border-radius:6px;padding:8px 10px;display:flex;flex-direction:column;gap:4px;word-break:break-all;';

    var credHeaderRow = document.createElement('div');
    credHeaderRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
    var credTitle = document.createElement('strong');
    credTitle.style.cssText = 'font-size:11px;color:#475569;';
    credTitle.textContent = t.receiptCredentialsTitle || I18N.en.receiptCredentialsTitle;
    credHeaderRow.appendChild(credTitle);

    var btnCopyCreds = document.createElement('button');
    btnCopyCreds.type = 'button';
    btnCopyCreds.id = 'adsos4-cmp-copy-credentials';
    btnCopyCreds.setAttribute('data-adsos-cmp-copy-credentials', '1');
    btnCopyCreds.style.cssText = 'background:#ffffff;color:#0f172a;border:1px solid #94a3b8;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;';
    btnCopyCreds.textContent = t.copyCredentials || I18N.en.copyCredentials;
    btnCopyCreds.onclick = function () {
      var latest = getReceiptCredentials();
      var copyPayload = JSON.stringify({ receipt_id: latest.receipt_id, receipt_token: latest.receipt_token });
      if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        try {
          void Promise.resolve(navigator.clipboard.writeText(copyPayload)).then(function () {
            btnCopyCreds.textContent = t.copiedCredentials || I18N.en.copiedCredentials;
          }).catch(function () {});
        } catch (_) {}
      }
      return copyPayload;
    };
    credHeaderRow.appendChild(btnCopyCreds);

    var receiptLine = document.createElement('div');
    receiptLine.id = 'adsos4-cmp-receipt-id';
    receiptLine.setAttribute('data-adsos-cmp-receipt-id', storedReceiptId);
    receiptLine.textContent = (t.receiptLabel || I18N.en.receiptLabel) + ': ' + (storedReceiptId || (t.receiptEmpty || I18N.en.receiptEmpty));

    var tokenLine = document.createElement('div');
    tokenLine.id = 'adsos4-cmp-receipt-token';
    tokenLine.setAttribute('data-adsos-cmp-receipt-token', storedReceiptToken);
    tokenLine.style.cssText = 'font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;color:#475569;';
    tokenLine.textContent = (t.receiptTokenLabel || I18N.en.receiptTokenLabel) + ': ' + (storedReceiptToken || (t.receiptEmpty || I18N.en.receiptEmpty));

    credentialsBox.appendChild(credHeaderRow);
    credentialsBox.appendChild(receiptLine);
    credentialsBox.appendChild(tokenLine);

    var dsarBtnRow = document.createElement('div');
    dsarBtnRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;';

    var dsarStatus = document.createElement('div');
    dsarStatus.id = 'adsos4-cmp-dsar-status';
    dsarStatus.setAttribute('role', 'status');
    dsarStatus.setAttribute('aria-live', 'polite');
    dsarStatus.setAttribute('data-adsos-dsar-status', '');
    dsarStatus.style.cssText = 'font-size:12px;color:#334155;min-height:18px;';

    function runModalDsar(action) {
      var latestCreds = getReceiptCredentials();
      var reqOpts = {
        action: action,
        request_type: action === 'erase' ? 'delete' : 'export',
        cmp_receipt_id: String(latestCreds.receipt_id || storedReceiptId || '').trim(),
        receipt_token: String(latestCreds.receipt_token || storedReceiptToken || '').trim()
      };
      if (opts && (opts.dsarEndpoint || opts.dsar_endpoint)) reqOpts.dsarEndpoint = opts.dsarEndpoint || opts.dsar_endpoint;
      if (opts && opts.endpoint) reqOpts.endpoint = opts.endpoint;
      if (opts && opts.brandId) reqOpts.brandId = opts.brandId;
      if (opts && typeof opts.fetchImpl === 'function') reqOpts.fetchImpl = opts.fetchImpl;
      dsarStatus.setAttribute('data-adsos-dsar-status', 'pending');
      dsarStatus.textContent = t.dsarSubmitting || I18N.en.dsarSubmitting;
      return Promise.resolve(api.submitVisitorDsar(reqOpts)).then(function (res) {
        if (res && res.ok) {
          var d = res.data || {};
          var reqId = String(d.dsar_id || d.request_id || (d.request && (d.request.dsar_id || d.request.request_id)) || '').trim();
          var stText = String(d.status || (d.request && d.request.status) || 'submitted').trim();
          dsarStatus.setAttribute('data-adsos-dsar-status', stText);
          if (reqId) dsarStatus.setAttribute('data-adsos-dsar-request-id', reqId);
          dsarStatus.style.color = '#166534';
          dsarStatus.textContent = (t.dsarSubmitted || I18N.en.dsarSubmitted) +
            (reqId ? (' (' + reqId + ')') : '') + ' — ' + stText;
        } else {
          var errMsg = String((res && (res.error || (res.data && (res.data.message || res.data.error)))) || 'error');
          dsarStatus.setAttribute('data-adsos-dsar-status', 'error');
          dsarStatus.style.color = '#991b1b';
          dsarStatus.textContent = (t.dsarFailed || I18N.en.dsarFailed) + ': ' + errMsg;
        }
        return res;
      });
    }

    var btnExport = document.createElement('button');
    btnExport.type = 'button';
    btnExport.id = 'adsos4-cmp-dsar-export';
    btnExport.className = 'adsos4-cmp-btn';
    btnExport.setAttribute('data-adsos-dsar-action', 'export');
    btnExport.style.cssText += 'background:#ffffff;color:#0f172a;border-color:#64748b;min-height:36px;padding:6px 12px;font-size:12px;';
    btnExport.textContent = t.exportData || I18N.en.exportData;
    btnExport.onclick = function () { return runModalDsar('export'); };

    var btnDelete = document.createElement('button');
    btnDelete.type = 'button';
    btnDelete.id = 'adsos4-cmp-dsar-delete';
    btnDelete.className = 'adsos4-cmp-btn';
    btnDelete.setAttribute('data-adsos-dsar-action', 'erase');
    btnDelete.style.cssText += 'background:#fef2f2;color:#991b1b;border-color:#dc2626;min-height:36px;padding:6px 12px;font-size:12px;';
    btnDelete.textContent = t.deleteData || I18N.en.deleteData;
    btnDelete.onclick = function () { return runModalDsar('erase'); };

    dsarBtnRow.appendChild(btnExport);
    dsarBtnRow.appendChild(btnDelete);
    dsarSection.appendChild(dsarHeading);
    dsarSection.appendChild(credentialsBox);
    dsarSection.appendChild(dsarBtnRow);
    dsarSection.appendChild(dsarStatus);

    card.appendChild(styleEl);
    card.appendChild(h2);
    card.appendChild(p);
    card.appendChild(form);
    card.appendChild(btnRow);
    card.appendChild(dsarSection);
    host.appendChild(card);

    host.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeModal();
      } else if (ev.key === 'Tab') {
        var focusable = card.querySelectorAll('button:not([disabled]), input:not([disabled])');
        if (!focusable.length) return;
        var first = focusable[0];
        var last = focusable[focusable.length - 1];
        if (ev.shiftKey && document.activeElement === first) {
          ev.preventDefault();
          last.focus();
        } else if (!ev.shiftKey && document.activeElement === last) {
          ev.preventDefault();
          first.focus();
        }
      }
    });

    document.body.appendChild(host);
    dialogHost = host;
    btnReject.focus();
  }

  function init(opts) {
    var o = opts || {};
    if (o.endpoint !== undefined) cmpConfig.endpoint = String(o.endpoint || '');
    if (o.dsarEndpoint !== undefined || o.dsar_endpoint !== undefined) {
      cmpConfig.dsarEndpoint = String(o.dsarEndpoint || o.dsar_endpoint || '');
    }
    if (o.brandId !== undefined || o.brand_id !== undefined) cmpConfig.brandId = String(o.brandId || o.brand_id || '');
    if (o.siteId !== undefined || o.site_id !== undefined) cmpConfig.siteId = String(o.siteId || o.site_id || '');
    if (o.zoneId !== undefined || o.zone_id !== undefined) cmpConfig.zoneId = String(o.zoneId || o.zone_id || '');
    if (o.visitorId !== undefined || o.visitor_id !== undefined || o.userKey !== undefined || o.user_key !== undefined) {
      cmpConfig.visitorId = String(o.visitorId || o.visitor_id || o.userKey || o.user_key || '');
    }
    if (o.visitorSig !== undefined || o.visitor_sig !== undefined) {
      cmpConfig.visitorSig = String(o.visitorSig || o.visitor_sig || '');
    }
    if (o.cmpVendor !== undefined || o.cmp_vendor !== undefined) {
      cmpConfig.cmpVendor = String(o.cmpVendor || o.cmp_vendor || 'adsos_cmp');
    }
    if (typeof o.fetchImpl === 'function') cmpConfig.fetchImpl = o.fetchImpl;
    currentLocale = detectLocale(o.locale);
    state = loadStoredState(o);
    if (o.region) state.region = String(o.region);
    installAPIs();
    notifyListeners();
    if (!state.decided && o.autoOpen !== false && typeof document !== 'undefined' && document.body) {
      open({ locale: currentLocale });
    }
    return buildConsentSignal(state);
  }

  var api = {
    version: '4.16.0',
    supportedLocales: SUPPORTED_LOCALES.slice(),
    detectLocale: detectLocale,
    init: init,
    open: open,
    close: closeModal,
    acceptAll: acceptAll,
    rejectAll: rejectAll,
    savePreferences: savePreferences,
    postCmpReceipt: postCmpReceipt,
    submitVisitorDsar: submitVisitorDsar,
    getConsent: function () { return buildConsentSignal(state); },
    getConsentPayload: getConsentPayload,
    getReceiptId: function () { return state.receiptId || ''; },
    getReceiptToken: function () { return state.receiptToken || ''; },
    getReceiptCredentials: getReceiptCredentials,
    getLabel: function (locale) { return I18N[detectLocale(locale)] || I18N.en; }
  };

  if (typeof root !== 'undefined') {
    root.AdsosCMP = api;
    root.AdsOSCMP = api;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
