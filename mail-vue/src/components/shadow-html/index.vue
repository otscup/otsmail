<template>
  <div class="content-box" ref="contentBox">
    <div ref="container" class="content-html" :class="{ 'is-dark': isDark }"></div>
  </div>
</template>

<script setup>
import { ref, onMounted, onBeforeUnmount, onUpdated, watch } from 'vue'
import DOMPurify from 'dompurify'

const props = defineProps({
  html: {
    type: String,
    required: true
  },
  showQuoteLabel: {
    type: String,
    default: '显示引用内容'
  },
  hideQuoteLabel: {
    type: String,
    default: '收起引用内容'
  }
})

const container = ref(null)
const contentBox = ref(null)
let shadowRoot = null
const isDark = ref(false)
let themeObserver = null
let contentResizeObserver = null

// 图片懒加载：先渲染文字与尺寸占位，图片进入视口（提前 400px）再换成真实 URL。
// 失败只标记一次，不重试、不反复改写 src。
const LAZY_SRC_ATTR = 'data-ots-src'
const PLACEHOLDER_PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'
let imgObserver = null

function loadLazyImage(img) {
  const src = img.getAttribute(LAZY_SRC_ATTR)
  if (!src) return
  img.classList.add('lazy-loading')
  img.addEventListener('load', () => {
    img.classList.remove('lazy-img', 'lazy-loading')
    img.classList.add('lazy-loaded')
  }, { once: true })
  img.addEventListener('error', () => {
    img.classList.remove('lazy-img', 'lazy-loading')
    img.classList.add('lazy-failed')
    img.removeAttribute(LAZY_SRC_ATTR)
  }, { once: true })
  img.setAttribute('src', src)
}

function setupLazyImages() {
  imgObserver?.disconnect()
  imgObserver = null
  if (!shadowRoot) return
  const images = Array.from(shadowRoot.querySelectorAll('.shadow-content img'))
  const pending = []
  images.forEach(img => {
    const src = img.getAttribute('src') || img.getAttribute(LAZY_SRC_ATTR)
    if (!src) return
    // srcset 会让浏览器绕过懒加载直接取图
    img.removeAttribute('srcset')
    if (/^(?:data:|cid:)/i.test(src)) return
    const hasSize = img.hasAttribute('width') || img.hasAttribute('height')
        || /(?:^|;)\s*(?:max-)?(?:width|height)\s*:/i.test(img.getAttribute('style') || '')
    img.setAttribute(LAZY_SRC_ATTR, src)
    img.classList.add('lazy-img')
    if (!hasSize) img.classList.add('lazy-img-block')
    img.setAttribute('src', PLACEHOLDER_PIXEL)
    pending.push(img)
  })
  if (pending.length === 0) return
  if (!('IntersectionObserver' in window)) {
    pending.forEach(loadLazyImage)
    return
  }
  imgObserver = new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return
      imgObserver?.unobserve(entry.target)
      loadLazyImage(entry.target)
    })
  }, { rootMargin: '400px 0px' })
  pending.forEach(img => imgObserver.observe(img))
}

// 引用块默认折叠：只处理正文最外层、文本足够长的 blockquote / gmail_quote，
// 避免对每一层嵌套引用都插一个按钮。
function setupQuoteFolding() {
  if (!shadowRoot) return
  const quotes = Array.from(shadowRoot.querySelectorAll('.shadow-content blockquote, .shadow-content .gmail_quote'))
  quotes.forEach(quote => {
    if (quote.dataset.otsQuote === '1') return
    if (quote.parentElement?.closest('blockquote, .gmail_quote')) return
    if ((quote.textContent || '').trim().length < 80) return
    quote.dataset.otsQuote = '1'
    quote.classList.add('ots-quote-collapsed')
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'ots-quote-toggle'
    toggle.textContent = props.showQuoteLabel
    toggle.addEventListener('click', () => {
      const collapsed = quote.classList.toggle('ots-quote-collapsed')
      toggle.textContent = collapsed ? props.showQuoteLabel : props.hideQuoteLabel
    })
    quote.parentNode?.insertBefore(toggle, quote)
  })
}

// 邮件正文是完全不可信的输入（任何人给你的地址发一封邮件就能投递 HTML）。
// Shadow DOM 只隔离样式，不是安全边界 —— 脚本照样在主页面上下文执行。
// 因此正文必须先经 DOMPurify 消毒再插入。
//
// 消毒策略：
//  - 禁止 script / iframe / object / embed / form 等可执行或可钓鱼的标签
//  - 禁止所有 on* 事件属性（DOMPurify 默认行为）
//  - 只允许 http / https / mailto / cid / data:image 这几类 URL，
//    显式挡掉 javascript: 与 data:text/html
//  - 外链统一加 target=_blank + rel=noopener noreferrer，避免 tabnabbing
// 邮件为了兼容窄屏客户端，普遍把版面写死成 600px：<table width="600">、style="width:600px"，
// 或者 <div style="max-width:600px;margin:0 auto">。阅读区比这个版面宽时，邮件自带的
// align="center" / margin:0 auto 会以阅读区为基准把整块正文居中，右移 (阅读区宽 - 版面宽) / 2；
// 而表头 logo 是整宽左对齐，看起来就像整封邮件斜着错开。消毒会整块删除 <style>，邮件原本
// 用来覆盖这个居中的规则（例如 td.layout{text-align:left}）也没了，偏移就重新出现。
// 这里只去掉"版面级"的居中：承载 >=360px 版面的单元格/表格不再 align=center，宽版面包装
// 不再用 auto 外边距。版面宽度本身不动，按钮、图标这类小尺寸居中不受影响。
const FIXED_WIDTH_MIN = 360

function declaredWidth(node) {
  const attr = parseInt(node.getAttribute('width'), 10)
  if (Number.isFinite(attr)) return attr
  const m = (node.getAttribute('style') || '').match(/(?:^|;)\s*(?:max-)?width\s*:\s*(\d{2,4})\s*px/i)
  return m ? Number(m[1]) : 0
}

function normalizeLayoutWidth(node, style) {
  const wide = declaredWidth(node) >= FIXED_WIDTH_MIN

  // 记下宽版面，供 autoScale 计算正文列宽（把信封进固定宽度的居中列里，
  // 既让正文在阅读区左右留白相等，又保持表头与正文的相对位置）
  if (wide) node.setAttribute('data-ots-wide', '1')

  // 宽度自适应的居中包装（margin:0 auto）同样会把整块正文推到右边
  if (wide && /\bauto\b/i.test(style)) {
    style = style.replace(/(?:^|;)\s*margin(?:-(?:left|right))?\s*:[^;]*\bauto\b[^;]*/gi, '')
  }

  // 承载宽版面的单元格：align="center" 只是把整版居中，去掉后版面贴左
  if (/^(TD|TH)$/.test(node.tagName) && /^center$/i.test(node.getAttribute('align') || '')) {
    const kids = Array.from(node.children || [])
    if (kids.some(k => k.tagName === 'TABLE' && declaredWidth(k) >= FIXED_WIDTH_MIN)) node.removeAttribute('align')
  }
  if (node.tagName === 'TABLE' && wide && /^center$/i.test(node.getAttribute('align') || '')) {
    node.removeAttribute('align')
  }
  return style
}

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank')
    node.setAttribute('rel', 'noopener noreferrer')
  }
  // 邮件里的 style/color 经常把白色文字写死；主题色必须优先。
  // 同时剔除 position:fixed/sticky，避免正文把固定定位元素盖到整个应用界面上。
  if (node.hasAttribute('style')) {
    const cleaned = normalizeLayoutWidth(node, node.getAttribute('style') || '')
      .replace(/(?:^|;)\s*(?:color|background(?:-color|-image)?)\s*:[^;]*/gi, '')
      .replace(/(?:^|;)\s*position\s*:\s*(?:fixed|sticky)\b[^;]*/gi, '')
      .replace(/expression\s*\(/gi, 'none(')
      .trim()
    if (cleaned) node.setAttribute('style', cleaned)
    else node.removeAttribute('style')
  } else {
    normalizeLayoutWidth(node, '')
  }
  node.removeAttribute('bgcolor')
  if (node.tagName === 'FONT') node.removeAttribute('color')
})

const PURIFY_CONFIG = {
  // style 整体禁用：@import / url() 会外发请求，:host 规则还能改写宿主、覆盖整个应用
  FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button',
                'textarea', 'select', 'base', 'link', 'meta'],
  FORBID_ATTR: ['srcdoc', 'formaction', 'ping'],
  ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|cid|tel):|data:image\/(?:png|jpe?g|gif|webp|bmp|svg\+xml);base64,|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
  ALLOW_DATA_ATTR: false,
  KEEP_CONTENT: true
}

// <body style="..."> 的内容会被拼进我们的 <style> 里，未经处理时可以用
// `}` 提前闭合选择器并注入任意 CSS 规则（界面伪装 / 内容遮挡）。
// 这里只保留一段单纯的声明串，剔除会改变 CSS 结构的字符。
function sanitizeInlineStyle(style) {
  if (!style) return ''
  return style
    .replace(/[<>{}@;]/g, ' ')
    .replace(/(?:^|\s)(?:color|background(?:-color|-image)?)\s*:[^;]*/gi, '')
    .replace(/(?:^|\s)position\s*:\s*(?:fixed|sticky)\b[^;]*/gi, '')
    .replace(/url\s*\(/gi, 'none(')
    .replace(/expression\s*\(/gi, 'none(')
    .slice(0, 500)
}

function updateContent() {
  if (!shadowRoot) return;

  // 1. 提取 <body> 的 style 属性（如果存在）
  const bodyStyleRegex = /<body[^>]*style="([^"]*)"[^>]*>/i;
  const bodyStyleMatch = props.html.match(bodyStyleRegex);
  const bodyStyle = sanitizeInlineStyle(bodyStyleMatch ? bodyStyleMatch[1] : '');

  // 2. 移除 <body> 标签（保留内容）
  const strippedHtml = props.html.replace(/<\/?body[^>]*>/gi, '');

  // 3. 消毒正文
  const cleanedHtml = DOMPurify.sanitize(strippedHtml, PURIFY_CONFIG);

  // 4. 将 body 的 style 应用到 .shadow-content
  shadowRoot.innerHTML = `
    <style>
      :host {
        all: initial;
        width: 100%;
        height: 100%;
        /* 建立包含块：即使正文里有 position:fixed，也被限制在阅读区内，盖不住应用界面 */
        transform: translateZ(0);
        font-family: -apple-system, Inter, BlinkMacSystemFont,
                    'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
        font-size: 15px;
        line-height: 1.7;
        color: #13181D;
        word-break: break-word;
      }

      h1, h2, h3, h4 {
          font-size: 18px;
          font-weight: 700;
      }

      p {
        margin: 0;
      }

      a {
        text-decoration: none;
        color: #0E70DF;
      }

      :host(.is-dark) {
        color: #E5E7EB;
      }

      :host(.is-dark) .shadow-content {
        background: transparent !important;
        color: var(--rd-text, #E5E7EB) !important;
      }

      :host(.is-dark) .shadow-content * {
        color: var(--rd-text, #E5E7EB) !important;
        background-color: transparent !important;
        border-color: rgba(148, 163, 184, .28) !important;
      }

      :host(.is-dark) a {
        color: var(--rd-accent, #67E8F9) !important;
      }

      .shadow-content {
        background: transparent !important;
        color: var(--rd-text, #13181D) !important;
        width: fit-content;
        height: fit-content;
        min-width: 100%;
        ${bodyStyle ? bodyStyle : ''} /* 注入 body 的 style */
      }

      /* 邮件自带的白色/浅色文字在白底或皮肤深色底上都要服从当前主题。 */
      .shadow-content *:not(a) {
        color: var(--rd-text, #13181D) !important;
        background-color: transparent !important;
      }

      .shadow-content a {
        color: var(--rd-accent, #2454d6) !important;
      }

      :host(.is-dark) .shadow-content {
        background: transparent !important;
        color: var(--rd-text, #E5E7EB) !important;
      }

      img:not(table img) {
        max-width: 100%;
        height: auto !important;
      }

      /* 图片占位骨架：有宽高属性的图片直接撑出占位，没有尺寸的给一个块级最小高度 */
      img.lazy-img {
        background: linear-gradient(100deg, #eef1f5 25%, #f7f9fc 37%, #eef1f5 63%);
        background-size: 300% 100%;
        animation: ots-lazy-shimmer 1.4s ease infinite;
        border-radius: 4px;
      }

      img.lazy-img-block {
        min-width: 120px;
        min-height: 60px;
      }

      img.lazy-loaded,
      img.lazy-loaded.lazy-img-block {
        min-width: 0;
        min-height: 0;
        background: none;
        animation: none;
      }

      /* 加载失败保持固定占位，不重试 */
      img.lazy-failed {
        min-height: 48px;
        background: repeating-linear-gradient(135deg, #f1f3f7 0 8px, #e7ebf1 8px 16px);
        border-radius: 4px;
        opacity: .7;
      }

      :host(.is-dark) img.lazy-img {
        background: linear-gradient(100deg, #1f2937 25%, #2b3648 37%, #1f2937 63%);
        background-size: 300% 100%;
      }

      :host(.is-dark) img.lazy-failed {
        background: repeating-linear-gradient(135deg, #1f2937 0 8px, #273244 8px 16px);
      }

      @keyframes ots-lazy-shimmer {
        0% { background-position: 100% 0; }
        100% { background-position: 0 0; }
      }

      /* 引用块折叠 */
      .ots-quote-collapsed {
        display: none !important;
      }

      .ots-quote-toggle {
        all: unset;
        display: inline-flex;
        align-items: center;
        margin: 6px 0;
        padding: 2px 8px;
        border: 1px solid rgba(120, 128, 145, .35);
        border-radius: 6px;
        font-size: 12px;
        line-height: 18px;
        color: #0E70DF !important;
        background-color: rgba(120, 128, 145, .08) !important;
        cursor: pointer;
      }

    </style>
    <div class="shadow-content">
      ${cleanedHtml}
    </div>
  `;

  setupLazyImages()
  setupQuoteFolding()
}

// 宽版面（>=360px）收成一个与阅读区等宽或更窄的居中列：
// 阅读区比版面宽时，正文列宽取版面自身宽度并左右平分留白；否则保持铺满。
// 这样既不会出现“正文表相对表头右移”，也不会左贴边。
function fitContentWidth(shadowContent, parentWidth) {
  let natural = 0
  shadowContent.querySelectorAll('[data-ots-wide]').forEach(el => {
    // 图片按 max-width:100% 自适应，不参与列宽计算
    if (el.tagName === 'TABLE' || el.tagName === 'DIV' || el.tagName === 'CENTER') {
      natural = Math.max(natural, declaredWidth(el))
    }
  })
  if (natural >= FIXED_WIDTH_MIN && natural < parentWidth) {
    shadowContent.style.width = `${natural}px`
    shadowContent.style.minWidth = '0'
    // 用内联样式居中：正文 <body style="margin:0"> 会被注入到 .shadow-content，
    // 样式表里的 margin:auto 会被它覆盖
    shadowContent.style.marginLeft = 'auto'
    shadowContent.style.marginRight = 'auto'
  } else {
    shadowContent.style.width = ''
    shadowContent.style.minWidth = ''
    shadowContent.style.marginLeft = ''
    shadowContent.style.marginRight = ''
  }
}

function autoScale() {
  if (!shadowRoot || !contentBox.value) return

  const parent = contentBox.value
  const shadowContent = shadowRoot.querySelector('.shadow-content')

  if (!shadowContent) return

  const parentWidth = parent.offsetWidth

  // 阅读区不可见时（隐藏标签页、布局切换瞬间）宽度为 0，按比例缩放会得到 zoom:0，
  // 正文会一直“消失”到下一次换信；直接跳过，等 ResizeObserver 拿到真实宽度再缩放。
  if (!parentWidth) {
    shadowRoot.host.style.zoom = ''
    return
  }

  // 先清掉上一轮 zoom 再测量：scrollWidth 会被 zoom 缩放，带着旧值算会让缩放值来回跳变
  shadowRoot.host.style.zoom = ''
  fitContentWidth(shadowContent, parentWidth)
  const childWidth = shadowContent.scrollWidth

  if (childWidth === 0) return

  // 只在内容超出阅读区时缩小，不再把窄内容放大
  const hostElement = shadowRoot.host
  hostElement.style.zoom = childWidth > parentWidth ? parentWidth / childWidth : ''
}

// 阅读区宽度会随窗口缩放、侧栏收起、单双栏切换变化，必须重新计算列宽与缩放；
// 否则从宽屏缩到窄屏后，600px 版面会被 overflow:hidden 直接裁掉。
function observeContentResize() {
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
  if (typeof ResizeObserver === 'undefined' || !contentBox.value) return
  contentResizeObserver = new ResizeObserver(() => autoScale())
  contentResizeObserver.observe(contentBox.value)
}

function ensureShadow() {
  if (!container.value) return
  if (!container.value.shadowRoot) shadowRoot = container.value.attachShadow({ mode: 'open' })
}

onMounted(() => {
  isDark.value = document.documentElement.dataset.theme === 'dark'
  themeObserver = new MutationObserver(() => { isDark.value = document.documentElement.dataset.theme === 'dark' })
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  ensureShadow()
  updateContent()
  autoScale()
  observeContentResize()
})

onBeforeUnmount(() => {
  themeObserver?.disconnect()
  imgObserver?.disconnect()
  imgObserver = null
  contentResizeObserver?.disconnect()
  contentResizeObserver = null
})

onUpdated(() => {
  // Vue may replace the host node; only rebuild if the shadow root was lost.
  if (!container.value?.shadowRoot) {
    ensureShadow()
    updateContent()
    autoScale()
  }
})

watch(() => props.html, () => {
  updateContent()
  autoScale()
})
</script>

<style scoped>
.content-box {
  width: 100%;
  height: 100%;
  overflow: hidden;
  font-family: -apple-system, Inter, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
}

.content-html {
  width: 100%;
  height: 100%;
}
</style>
