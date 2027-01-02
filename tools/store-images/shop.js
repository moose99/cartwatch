// A plain, made-up shop page for the store images. Product prices sit in the same places
// as on Amazon so the extension can read them, but nothing here copies Amazon's look.
const headphones = `
  <path d="M52 128 V104 a58 58 0 0 1 116 0 V128" fill="none" stroke="#33414A" stroke-width="13" stroke-linecap="round"/>
  <path d="M66 100 a45 45 0 0 1 88 0" fill="none" stroke="#5D6E78" stroke-width="5" stroke-linecap="round"/>
  <rect x="34" y="114" width="38" height="66" rx="18" fill="#33414A"/><rect x="62" y="120" width="16" height="54" rx="8" fill="#8A9AA3"/>
  <rect x="148" y="114" width="38" height="66" rx="18" fill="#33414A"/><rect x="142" y="120" width="16" height="54" rx="8" fill="#8A9AA3"/>`;
const coffee = `
  <path d="M62 52 H158 L168 190 a8 8 0 0 1 -8 8 H60 a8 8 0 0 1 -8 -8 Z" fill="#5B3A29"/>
  <path d="M62 52 L66 32 H154 L158 52 Z" fill="#7A5140"/><rect x="66" y="38" width="88" height="5" fill="#4A2E20"/>
  <rect x="68" y="88" width="84" height="74" rx="6" fill="#F4E9DA"/>
  <text x="110" y="112" text-anchor="middle" font-size="17" font-weight="800" fill="#5B3A29">ACME</text>
  <g transform="rotate(-28 110 138)"><ellipse cx="110" cy="138" rx="19" ry="12" fill="#5B3A29"/><path d="M92 138 q9 -6 18 0 t18 0" fill="none" stroke="#F4E9DA" stroke-width="2.5"/></g>`;

const PRODUCTS = {
  B0ACMEHDP1: { title: 'Acme Wireless Headphones, Over Ear, Slate', price: '249.00', art: headphones, tint: '#E6ECEF' },
  B0ACMECOF1: { title: 'Acme Coffee Beans, Dark Roast, 2 lb', price: '26.49', art: coffee, tint: '#F4ECE2' },
};

const line = (w, top = 9) => `<i style="display:block;width:${w};height:8px;border-radius:4px;background:#E4E8E9;margin-top:${top}px"></i>`;

module.exports = asin => {
  const p = PRODUCTS[asin];
  if (!p) return '';
  return `<!doctype html><meta charset="utf-8"><title>${p.title}</title><style>
    * { box-sizing: border-box; margin: 0 } body { font: 14px/1.4 Inter, Arial, sans-serif; color: #26323A; background: #fff }
    header { display: flex; align-items: center; gap: 14px; height: 50px; padding: 0 24px; background: #EDF0F1 }
    header b { flex: 1; height: 28px; border-radius: 14px; background: #fff } header i { width: 54px; height: 9px; border-radius: 5px; background: #CFD6D9 }
    main { display: flex; gap: 28px; padding: 24px } .art { width: 270px; height: 236px; border-radius: 14px; background: ${p.tint}; flex: none }
    .art svg { display: block; width: 100%; height: 100% } h1 { font-size: 22px; line-height: 1.25 } .price { margin: 12px 0 4px; font-size: 26px; font-weight: 600 }
    button { display: block; width: 100%; height: 40px; margin-top: 10px; border: 1px solid #A9B4B9; border-radius: 9px; font: 600 14px Inter, Arial; background: #fff; color: #26323A }
    #buy-now-button { background: #45545D; border-color: #45545D; color: #fff } .a-offscreen { position: absolute; left: -9999px }
  </style>
  <header><i></i><b></b><i></i></header>
  <main><div class="art"><svg viewBox="0 0 220 220">${p.art}</svg></div>
    <div style="flex:1"><h1 id="productTitle">${p.title}</h1>
      <div class="price" id="corePrice_feature_div"><span class="a-price"><span class="a-offscreen">$${p.price}</span><span aria-hidden="true">$${p.price}</span></span></div>
      ${line('92%')}${line('78%')}${line('85%')}
      <div style="height:12px"></div><button>Add to cart</button><button id="buy-now-button">Buy now</button>
      ${line('90%', 26)}${line('96%')}${line('70%')}${line('88%')}${line('60%')}
    </div></main>`;
};
