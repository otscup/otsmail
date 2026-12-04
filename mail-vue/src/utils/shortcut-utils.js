/**
 * 全局快捷键共用的判断，避免各页面各写一份、行为漂移。
 */

/** 输入法合成中（中文/日文等）不响应单键快捷键 */
export function isImeComposing(event) {
	return !!event?.isComposing || event?.keyCode === 229;
}

/** 焦点是否在可输入控件上 */
export function isTypingTarget(el) {
	if (!el) return false;
	const tag = el.tagName?.toLowerCase();
	return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

/**
 * 是否有真正可见的 Element Plus 弹层。
 *
 * el-dialog / el-message-box 关闭后节点仍留在 DOM（v-show display:none），
 * 所以不能用 querySelector 是否存在来判断，否则只要页面上挂载过弹窗，
 * 快捷键就会被永久吞掉（写信框始终挂着两个 dialog，属于必然触发）。
 */
export function hasVisibleOverlay() {
	return Array.from(document.querySelectorAll('.el-overlay, .el-message-box'))
		.some(el => el.getClientRects().length > 0);
}
