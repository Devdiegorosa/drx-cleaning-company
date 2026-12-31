document.addEventListener("DOMContentLoaded", () => {
  /* DRX Cleaning Company — Safe front-end interactions + backend quote form */

  const liveOrigin = ["https://www.drxcleaning.com", "https://drxcleaning.com"].includes(window.location.origin);

  // Load reCAPTCHA lazily; wait for the widget before attempting a request.
  let captchaLoadPromise;
  let captchaReadyResolve;
  let captchaReadyReject;
  const waitMs = (ms) => new Promise((_, reject) => {
    setTimeout(() => reject(new Error("Verification timed out")), ms);
  });

  function loadRecaptcha() {
    if (window.grecaptcha && window.RECAPTCHA_WIDGET_ID !== undefined) return Promise.resolve();
    if (!captchaLoadPromise) {
      captchaLoadPromise = new Promise((resolve, reject) => {
        captchaReadyResolve = resolve;
        captchaReadyReject = reject;
        let script = document.getElementById("drx-recaptcha-script");
        if (script) script.remove();
        script = document.createElement("script");
        script.id = "drx-recaptcha-script";
        script.src = "https://www.google.com/recaptcha/api.js?onload=onRecaptchaApiLoad&render=explicit";
        script.async = true;
        script.onerror = () => reject(new Error("Could not load verification"));
        document.body.appendChild(script);
      });
      captchaLoadPromise = Promise.race([captchaLoadPromise, waitMs(15000)]).catch((err) => {
        captchaLoadPromise = undefined;
        throw err;
      });
    }
    return captchaLoadPromise;
  }

  function track(name, params = {}) {
    // Never send names, phone numbers, emails, messages or consent records.
    if (liveOrigin && typeof window.gtag === "function") window.gtag("event", name, params);
  }
  document.addEventListener("click", (event) => {
    const a = event.target.closest("a[href]");
    if (!a) return;
    const href = a.getAttribute("href") || "";
    const method = href.startsWith("tel:") ? "phone" :
      href.startsWith("sms:") ? "sms" :
      href.startsWith("mailto:") ? "email" :
      /^https:\/\/(?:wa\.me|api\.whatsapp\.com)(?:\/|$)/i.test(href) ? "whatsapp" : "";
    if (method) track("contact_click", {contact_method: method});
  });

  (() => {
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const revealElements = document.querySelectorAll(".reveal");

    if ("IntersectionObserver" in window && !prefersReducedMotion) {
      const observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("in");
              observer.unobserve(entry.target);
            }
          });
        },
        { threshold: 0.12 }
      );

      revealElements.forEach((el) => observer.observe(el));
    } else {
      revealElements.forEach((el) => el.classList.add("in"));
    }

    const mainNav = document.getElementById("mainNav");

    if (mainNav) {
      window.addEventListener(
        "scroll",
        () => {
          mainNav.style.boxShadow =
            window.scrollY > 60 ? "0 4px 30px rgba(0,0,0,0.35)" : "none";
        },
        { passive: true }
      );
    }

    const quoteForm = document.getElementById("quoteForm");

    if (quoteForm) {
      if (liveOrigin) quoteForm.addEventListener("focusin", () => loadRecaptcha().catch(() => {}), {once: true});

      quoteForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        const btn = document.getElementById("submitBtn");
        const status = document.getElementById("quoteStatus");
        if (!liveOrigin) {
          if (status) status.textContent = "Preview only. Quote requests are disabled to protect live customer records.";
          return;
        }
        if (!btn || btn.disabled) return;
        const promoInput = quoteForm.elements.namedItem("promoCode");
        if (promoInput) promoInput.value = promoInput.value.trim().toUpperCase();
        if (!quoteForm.checkValidity()) {
          quoteForm.reportValidity();
          return;
        }
        const originalHtml = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="bi bi-hourglass-split me-2"></i> Sending...';
        if (status) status.textContent = "Verifying and sending your request…";
        let sent = false;
        try {
          await loadRecaptcha();
          const smsCheck = document.getElementById("smsConsentCheck");
          grecaptcha.reset(window.RECAPTCHA_WIDGET_ID);
          const verification = new Promise((resolve, reject) => {
            window.__recaptchaResolve = resolve;
            window.__recaptchaReject = reject;
            try { grecaptcha.execute(window.RECAPTCHA_WIDGET_ID); } catch (err) { reject(err); }
          });
          const recaptchaToken = await Promise.race([verification, waitMs(90000)]);
          if (!recaptchaToken) throw new Error("Verification unavailable");

          const payload = Object.fromEntries(new FormData(quoteForm).entries());
          // The current live backend accepts details, but not a separate promo field.
          // Preserve the request in the existing CRM/email intake pending v2 cutover.
          const manualPromoReview = payload.promoCode === "DRX10";
          if (manualPromoReview) {
            const details = "Promotion requested: DRX10 — manual eligibility and final price review required.\n" + String(payload.message ?? "");
            if (details.length > 2000) throw new Error("Quote details too long");
            payload.message = details;
          }
          payload.page = window.location.origin + window.location.pathname;
          payload.recaptchaToken = recaptchaToken;
          payload.smsConsent = Boolean(smsCheck && smsCheck.checked);
          payload.smsConsentMethod = "web_form";
          payload.smsConsentSource = "website";
          payload.smsConsentTimestamp = new Date().toISOString();
          payload.consentTextVersion = "drx-sms-consent-2026-12-24";
          const response = await fetch("https://drx-cleaning-backend.vercel.app/api/quote", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(20000)
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || result.success !== true) throw new Error("Quote request failed");
          sent = true;
          btn.classList.add("sent");
          btn.innerHTML = '<i class="bi bi-check-circle-fill me-2"></i> Request sent!';
          btn.style.background = "linear-gradient(135deg,#1a7a45,#22a05a)";
          if (status) {
            status.textContent = manualPromoReview
              ? "Thank you! DRX10 was requested. Our team will confirm eligibility and final price during business hours. Please wait for confirmation before accepting an automated quote."
              : "Thank you! Your quote request was sent. We will follow up during business hours.";
            // Only the trusted CRM host may supply the next step.
            try {
              const next=new URL(result.confirmationUrl);
              if(!manualPromoReview && next.origin==="https://app.drxcleaning.com" && next.pathname==="/api/webhooks/drx-hunter" && next.searchParams.has("intake")){
                status.textContent = "Thank you! Your request was registered. Continue to view your quote and choose an appointment, or our team will follow up. ";
                const link=document.createElement("a");
                link.href=next.href;link.textContent="Continue to your quote";link.style.textDecoration="underline";link.rel="noreferrer";
                status.append(link);
              }
            } catch {}
          }
          quoteForm.reset();
          // Count only confirmed form submissions, not the mere click on Submit.
          track("generate_lead", {lead_source: "website_quote"});
        } catch (error) {
          if (status) status.textContent = "We couldn't confirm your request. Please call (321) 367-3340 or try again.";
          btn.classList.remove("sent");
          btn.innerHTML = originalHtml;
          btn.disabled = false;
        } finally {
          window.__recaptchaResolve = null;
          window.__recaptchaReject = null;
          if (window.grecaptcha && window.RECAPTCHA_WIDGET_ID !== undefined) {
            try { grecaptcha.reset(window.RECAPTCHA_WIDGET_ID); } catch (_) {}
          }
          if (sent) {
            // Keep successful confirmation visible until the visitor starts a new request.
            quoteForm.addEventListener("input", () => {
              btn.disabled = false;
              btn.classList.remove("sent");
              btn.style.background = "";
              btn.innerHTML = originalHtml;
              if (status) status.textContent = "";
            }, {once: true});
          }
        }
      });
    }
  })();

  // reCAPTCHA Invisible v2 — render + callback wiring
  window.onRecaptchaApiLoad = function () {
    try {
      const container = document.getElementById("recaptchaContainer");
      if (!container || !window.grecaptcha) throw new Error("Verification unavailable");
      if (window.RECAPTCHA_WIDGET_ID === undefined) {
        window.RECAPTCHA_WIDGET_ID = grecaptcha.render("recaptchaContainer", {
          sitekey: "6Lel5bQrAAAAAMGh1WhrRVG2pEQE1twUsfFdb_pF",
          size: "invisible",
          badge: "inline",
          callback: token => window.__recaptchaResolve?.(token),
          "error-callback": () => window.__recaptchaReject?.(new Error("Verification failed")),
          "expired-callback": () => window.__recaptchaReject?.(new Error("Verification expired"))
        });
      }
      captchaReadyResolve?.();
    } catch (err) { captchaReadyReject?.(err); }
  };

  // LOADER
  const loader = document.querySelector(".page-loader");

  window.addEventListener("load", () => {
    if (!loader) return;

    setTimeout(() => {
      loader.classList.add("hide-loader");
    }, 200);
  });

  // HERO VIDEO — desktop/tablet only
  window.addEventListener("load", () => {
    const heroVideo = document.querySelector(".hero-video");
    if (!heroVideo) return;

    if (window.innerWidth < 768) {
      return;
    }

    if (heroVideo.dataset.loaded === "true") {
      return;
    }

    heroVideo.dataset.loaded = "true";

    const source = document.createElement("source");

    if (window.innerWidth <= 992) {
      source.src = "videos/cleaning-hero-tablet.webm";
    } else {
      source.src = "videos/cleaning-hero.webm";
    }

    source.type = "video/webm";

    heroVideo.appendChild(source);
    heroVideo.preload = "auto";
    heroVideo.autoplay = true;

    heroVideo.load();
    heroVideo.play().catch(() => {});
  });
});
/* DRX multilingual interface: no external translation services, no CRM changes. */
(() => {
  const start = () => {
    const nav = document.querySelector("#navMenu");
    if (!nav || document.getElementById("drx-language")) return;
    const choices = {"en-US":"English (US)","pt-BR":"Português (BR)","es":"Español"};
    const storageKey = "drx.website.language";
    const normalise = value => value.trim().replace(/\s+/g," ");
    const excluded = "script,style,noscript,svg,textarea,input,[contenteditable],.premium-wordmark,.drx-language-picker";
    const dynamic = "#quoteStatus,#submitBtn";
    const wrapper = document.createElement("div");
    wrapper.className = "drx-language-picker";
    const select = document.createElement("select");
    select.id = "drx-language";
    select.setAttribute("aria-label","Language / Idioma");
    for (const [value,label] of Object.entries(choices)) {
      const option = new Option(label,value);
      option.lang = value;
      select.add(option);
    }
    const status = document.createElement("small");
    status.className = "drx-language-status";
    status.setAttribute("role","status");
    wrapper.append(select,status);
    nav.appendChild(wrapper);

    // Use the canonical page identifier (also handles /index.html and /).
    // The 404 page does not declare a canonical URL.
    const canonical = document.querySelector('link[rel="canonical"]');
    const path = canonical ? new URL(canonical.href).pathname : "/404";
    const page = path.replace(/^\/+|\/+$/g,"").replace(/\.html$/i,"") || "index";
    const safePage = /^[a-z0-9-]+$/.test(page) ? page : "404";
    const originals = new Map();
    const headings = [];
    const attributes = [];
    const title = document.title;
    const nodes = root => {
      const result = [];
      const walker = document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const n = walker.currentNode;
        if (n.data.trim() && n.parentElement && !n.parentElement.closest(excluded)) result.push(n);
      }
      return result;
    };
    for (const n of nodes(document.body)) {
      const option = n.parentElement.closest("option");
      // Keep the existing English option values and form payload contract.
      if (option && !option.hasAttribute("value")) option.value = option.value;
      if (!n.parentElement.closest(dynamic)) originals.set(n,n.data);
    }
    for (const h of document.querySelectorAll("h1,h2,h3,h4,h5,h6")) {
      const children = nodes(h).filter(n => originals.has(n));
      if (children.length > 1) headings.push([children,"@heading:"+JSON.stringify(children.map(n=>normalise(n.data)))]);
    }
    for (const el of document.querySelectorAll("[placeholder],[aria-label],[title],[alt]")) {
      if (el.closest(".drx-language-picker,script,style,svg,.premium-wordmark")) continue;
      for (const key of ["placeholder","aria-label","title","alt"]) if (el.hasAttribute(key)) attributes.push([el,key,el.getAttribute(key)]);
    }
    const cache = new Map();
    const dynamicOriginals = new WeakMap();
    let current = "en-US", currentDict = {}, generation = 0;
    const has = (d,k) => Object.prototype.hasOwnProperty.call(d,k);
    const withSpace = (original,translation) => original.match(/^\s*/)[0]+translation+original.match(/\s*$/)[0];
    const translate = (value,dict) => has(dict,normalise(value)) && typeof dict[normalise(value)] === "string" ? withSpace(value,dict[normalise(value)]) : value;
    function dynamicOriginal(value) {
      const key = normalise(value);
      if (has(currentDict,key)) return value;
      for (const d of cache.values()) {
        if (has(d,key)) return value;
        for (const [english,label] of Object.entries(d)) {
          if (typeof label === "string" && label === key) return withSpace(value,english);
        }
      }
      return value;
    }
    function refreshDynamic() {
      for (const el of document.querySelectorAll(dynamic)) {
        for (const n of nodes(el)) {
          let record = dynamicOriginals.get(n);
          if (!record || n.data !== record.rendered) record = {original:dynamicOriginal(n.data)};
          const next = translate(record.original,currentDict);
          record.rendered = next;
          dynamicOriginals.set(n,record);
          if (n.data !== next) n.data = next;
        }
      }
    }
    // Existing form validation/submission logic is untouched; translate only
    // the rendered feedback and button labels, never request data.
    refreshDynamic();
    if ("MutationObserver" in window) {
      const observer = new MutationObserver(refreshDynamic);
      for (const el of document.querySelectorAll(dynamic)) observer.observe(el,{childList:true,characterData:true,subtree:true});
    }

    async function dictionary(language) {
      if (language === "en-US") return {};
      if (!cache.has(language)) {
        const response = await fetch("/i18n/"+language+"/"+safePage+".json",{credentials:"same-origin"});
        if (!response.ok) throw new Error("Language unavailable");
        cache.set(language,await response.json());
      }
      return cache.get(language);
    }
    async function apply(language) {
      if (!has(choices,language)) language = "en-US";
      const request = ++generation;
      try {
        const dict = await dictionary(language);
        if (request !== generation) return;
        for (const [n,value] of originals) if(n.isConnected) n.data=translate(value,dict);
        for (const [children,key] of headings) {
          const values = dict[key];
          if (Array.isArray(values) && values.length===children.length) children.forEach((n,i)=>{if(n.isConnected)n.data=withSpace(originals.get(n),values[i]);});
        }
        for (const [el,key,value] of attributes) if (el.isConnected) el.setAttribute(key,translate(value,dict));
        document.title=translate(title,dict);
        current=language;
        currentDict=dict;
        refreshDynamic();
        document.documentElement.lang=language;
        select.value=language;
        status.textContent="";
        try {localStorage.setItem(storageKey,language);} catch {}
      } catch {
        if (request !== generation) return;
        select.value=current;
        status.textContent={ "en-US":"Language unavailable. Try again.", "pt-BR":"Idioma indisponível. Tente novamente.", "es":"Idioma no disponible. Inténtelo de nuevo." }[current];
      }
    }
    select.addEventListener("change",()=>apply(select.value));
    let remembered;
    try {remembered=localStorage.getItem(storageKey);} catch {}
    if (remembered && has(choices,remembered)) apply(remembered);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded",start,{once:true});
  else start();
})();
