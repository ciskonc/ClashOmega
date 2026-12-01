// ClashOmega — Popup JS
// 与 background.js 通过 chrome.runtime.sendMessage 通信

// ──── 工具函数 ────

function sendToBackground(message) {
  // v1.4.9 修复：原实现永远 resolve(response || {})，完全忽略 chrome.runtime.lastError，
  // 传输失败被伪装成"空对象成功" → 调用方误判（如把通信失败渲染成"Native Host 未安装"）。
  // 现在：传输失败时 resolve { success:false, __transportError:true, error } ——
  //   1) 调用方的 if (result && result.success) 失败分支能真正生效；
  //   2) 不用 reject：全文件 30+ 处 await 调用大多没有 catch，reject 会变成
  //      unhandled rejection 直接中断事件处理器（比原问题更糟）。
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(message, (response) => {
        const err = chrome.runtime.lastError;
        if (err) {
          resolve({ success: false, __transportError: true, error: err.message || 'runtime_error' });
          return;
        }
        resolve(response || {});
      });
    } catch (e) {
      resolve({ success: false, __transportError: true, error: String((e && e.message) || e) });
    }
  });
}

/**
 * 规则域名/值合法性校验（上游防护）
 * v1.4.9：Native Host 侧已加转义（ConvertTo-YamlScalar / ConvertTo-JsScalar），
 * 但扩展侧同样需要一道白名单 —— 规则值最终会进入 YAML / .js 脚本文件，
 * 只允许安全的域名形态字符，避免引号/逗号/换行/反斜杠/控制字符一路透传。
 * 允许：字母、数字、点、连字符、下划线、冒号（IPv6）、星号与问号（通配符）、百分号（编码）
 * @param {string} value - 待校验的规则值
 * @returns {boolean}
 */
function isValidRuleDomain(value) {
  if (typeof value !== 'string') return false;
  const v = value.trim();
  if (!v || v.length > 253) return false;
  // 不允许任何空白、引号、反斜杠、逗号、尖括号、# & * 之外的控制字符
  // 逗号是规则分隔符，含逗号会破坏规则结构；引号/反斜杠/换行会破坏 YAML 与 JS 字符串
  if (/[\s"'\\,;<>|]/.test(v)) return false;
  // 控制字符
  if (/[\x00-\x1F\x7F]/.test(v)) return false;
  // 只允许域名/通配符/IP 形态字符
  if (!/^[A-Za-z0-9._:*?%!~+\[\]-]+$/.test(v)) return false;
  return true;
}

// ──── v1.4.9：chrome.storage.session 安全封装 ────
// storage.session 为 Chrome 102+ API；manifest 已声明 minimum_chrome_version=102，
// 但双重防护：任何异常（含未来 API 行为变化）都降级为空结果，不让渲染链中断。
async function safeSessionGet(key) {
  try { return await chrome.storage.session.get(key); } catch (e) { return {}; }
}
async function safeSessionSet(obj) {
  try { return await chrome.storage.session.set(obj); } catch (e) { /* 静默 */ }
}
async function safeSessionRemove(key) {
  try { return await chrome.storage.session.remove(key); } catch (e) { /* 静默 */ }
}

/**
 * HTML 转义：防止 XSS 注入
 * 用于将用户输入（域名、规则等）安全地插入到 HTML 属性中
 */
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 安全创建带文本内容的元素
 * @param {string} tag - 标签名
 * @param {object} [props] - 属性对象（className, title, dataset 等）
 * @param {string} [text] - 文本内容
 * @returns {HTMLElement}
 */
function el(tag, props, text) {
  const node = document.createElement(tag);
  if (props) {
    if (props.className) node.className = props.className;
    if (props.title) node.title = props.title;
    if (props.dataset) {
      for (const [k, v] of Object.entries(props.dataset)) {
        node.dataset[k] = v;
      }
    }
    if (props.style) node.style.cssText = props.style;
  }
  if (text != null) node.textContent = text;
  return node;
}

function showToast(message, type = '', options = {}) {
  const old = document.querySelector('.toast');
  if (old) old.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type ? 'toast--' + type : ''}`;

  if (options.action) {
    toast.classList.add('toast--actionable');
    const textSpan = document.createElement('span');
    textSpan.className = 'toast-text';
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    const btn = document.createElement('button');
    btn.className = 'toast-action-btn';
    btn.textContent = options.action.label;
    btn.addEventListener('click', async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      const originalLabel = btn.textContent;
      btn.textContent = '...';
      try {
        await options.action.callback();
      } finally {
        btn.disabled = false;
        btn.textContent = originalLabel;
        toast.remove();
      }
    });
    toast.appendChild(btn);
  } else {
    toast.textContent = message;
  }

  document.body.appendChild(toast);

  const duration = options.duration || (options.action ? 8000 : 2500);
  setTimeout(() => toast.remove(), duration);
}

/**
 * 触发重启 Clash
 */
async function triggerRestartClash() {
  const btn = document.getElementById('restart-clash-btn');
  if (!btn) return null;
  const originalText = btn.textContent;
  btn.disabled = true;
  btn.textContent = '...';
  // M4 修复（v1.4.5）：统一使用 try/finally，确保异常路径也能恢复按钮状态
  try {
    const result = await sendToBackground({ action: 'restartClash' });
    if (result && result.success) {
      showToast(I18N.t('restart_clash_success'), 'success');
      setTimeout(() => { initPopup(); }, 300);
    } else {
      showToast(I18N.t('restart_clash_failed'), 'error');
    }
    return result;
  } finally {
    btn.disabled = false;
    btn.textContent = originalText;
  }
}

/**
 * 显示 Native Host 错误
 */
function showNativeError(result, fallbackKey) {
  if (result && result.error) {
    // Minor 修复（v1.4.5）：统一 toLowerCase，与 renderScriptRuleFailure 保持一致
    // 原实现 err.includes('native messaging host') 大小写敏感，
    // Chromium 在不同版本可能抛出 "Native messaging host" / "native messaging host" 等变体
    const err = String(result.error).toLowerCase();
    // ★ 方案 2A（v1.4.2）：收紧匹配条件，只匹配 Native Messaging 专有错误
    // 原实现 err.includes('not found') 过宽，把 Native Host 返回的 'Config file not found'
    // 误判为 Native Host 未安装，导致设置页显示"已安装"但删除规则提示"未安装"的矛盾
    // Native Host 真未安装时 Chrome 抛出的 chrome.runtime.lastError 文案包含 "native messaging host"
    if (err.includes('native messaging host') || err.includes('native host not installed')) {
      showToast(I18N.t('error_native_not_installed'), 'error');
      console.error('Native Host error:', err, '| Extension ID:', chrome.runtime.id);
      return;
    }
    // 未匹配 Native Messaging 专有错误时，显示原始错误文案（保留原大小写）
    showToast(result.error, 'error');
    return;
  }
  if (result && result.message) {
    showToast(result.message, 'error');
    return;
  }
  showToast(I18N.t(fallbackKey || 'error_native_host'), 'error');
}

// ──── 主题系统 ────

/**
 * 初始化主题：从 storage 读取并应用
 * 同时根据系统主题设置玻璃拟态变体
 */
async function initTheme() {
  const { settings } = await chrome.storage.local.get('settings');
  let theme = settings?.theme || 'auto';
  // 玻璃拟态主题暂未启用，回退到 auto
  if (theme === 'glass') {
    theme = 'auto';
    settings.theme = 'auto';
    await chrome.storage.local.set({ settings });
  }
  applyTheme(theme);
}

/**
 * 应用主题到 document.documentElement
 * @param {string} theme - 'auto' | 'md3-light' | 'md3-dark' | 'glass'
 */
function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);

  // 玻璃拟态主题：根据系统主题设置变体
  if (theme === 'glass') {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.setAttribute('data-glass-variant', prefersDark ? 'dark' : 'light');
  } else {
    document.documentElement.removeAttribute('data-glass-variant');
  }
}

/**
 * 渲染主题选择器当前值
 */
async function renderThemeSetting() {
  const select = document.getElementById('theme-select');
  if (!select) return;
  const { settings } = await chrome.storage.local.get('settings');
  const theme = settings?.theme || 'auto';
  select.value = theme;
}

/**
 * 监听系统主题变化，实时切换玻璃拟态变体
 */
function bindSystemThemeListener() {
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    const currentTheme = document.documentElement.getAttribute('data-theme');
    if (currentTheme === 'glass') {
      const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-glass-variant', prefersDark ? 'dark' : 'light');
    }
  });
}

// ──── 模块化标签页布局系统 ────

/**
 * 所有可用模块定义
 * key: 模块 ID（对应 data-module 属性）
 * nameKey: i18n key 用于显示模块名称
 */
const AVAILABLE_MODULES = [
  { id: 'proxy-mode',   nameKey: 'module_proxy_mode' },
  { id: 'clash-remote', nameKey: 'clash_remote_title' },
  { id: 'domain-check', nameKey: 'module_domain_check' },
  { id: 'quick-add',    nameKey: 'module_quick_add' },
  { id: 'batch-detect', nameKey: 'module_batch_detect' },
  { id: 'script-rules', nameKey: 'module_script_rules' },
  { id: 'rule-list',    nameKey: 'module_rule_list' },
  { id: 'settings',     nameKey: 'module_settings' }
];

/**
 * 标签页布局版本号
 * 当默认布局结构发生重大变更时递增，旧版保存的布局将自动重置为新默认布局
 */
const LAYOUT_VERSION = 4;

/**
 * 获取默认标签页布局
 * 标签页 1：浏览器代理模式 + Clash 远程管理 + 域名检测（高频操作置首）
 * 标签页 2：规则管理（快捷添加 + 批量检测 + 脚本规则 + 内置规则）
 * 标签页 3：设置
 */
function getDefaultTabLayout() {
  return {
    layoutVersion: LAYOUT_VERSION,
    tabs: [
      { id: 'tab-1', name: '', nameKey: 'default_tab_1', modules: ['proxy-mode', 'clash-remote', 'domain-check'] },
      { id: 'tab-2', name: '', nameKey: 'default_tab_2', modules: ['quick-add', 'batch-detect', 'script-rules', 'rule-list'] },
      { id: 'tab-3', name: '', nameKey: 'default_tab_3', modules: ['settings'] }
    ],
    activeTabId: 'tab-1'
  };
}

/**
 * 获取标签页布局（用户自定义或默认）
 * 兼容旧版 tabOrder 设置
 */
async function getTabLayout() {
  const { settings } = await chrome.storage.local.get('settings');
  const layout = settings?.tabLayout;
  // 版本检查：如果保存的布局版本与当前版本不匹配，重置为新默认布局
  if (layout && Array.isArray(layout.tabs) && layout.tabs.length > 0) {
    if (layout.layoutVersion !== LAYOUT_VERSION) {
      const defaultLayout = getDefaultTabLayout();
      await saveTabLayout(defaultLayout);
      return defaultLayout;
    }
    // 校验：所有模块 ID 必须有效，所有标签页的模块必须存在于 AVAILABLE_MODULES
    const validModuleIds = AVAILABLE_MODULES.map(m => m.id);
    const validatedTabs = layout.tabs.map(tab => ({
      ...tab,
      modules: (tab.modules || []).filter(mId => validModuleIds.includes(mId))
    }));
    // 确保所有模块都被分配（防止模块丢失）
    const assignedModules = new Set(validatedTabs.flatMap(t => t.modules));
    validModuleIds.forEach(mId => {
      if (!assignedModules.has(mId)) {
        // 将未分配的模块放入第一个标签页
        if (validatedTabs.length > 0) {
          validatedTabs[0].modules.push(mId);
        }
      }
    });
    return {
      layoutVersion: LAYOUT_VERSION,
      tabs: validatedTabs,
      activeTabId: layout.activeTabId || (validatedTabs.length > 0 ? validatedTabs[0].id : '')
    };
  }
  // 兼容旧版 tabOrder：将旧顺序映射为新布局
  const oldOrder = settings?.tabOrder;
  if (Array.isArray(oldOrder) && oldOrder.length === 4) {
    const mapping = {
      'domain':  ['domain-check'],
      'mode':    ['proxy-mode'],
      'rules':   ['quick-add', 'batch-detect', 'script-rules', 'rule-list'],
      'settings':['settings']
    };
    const nameKeys = {
      'domain': 'default_tab_1',
      'mode': 'tab_mode',
      'rules': 'default_tab_2',
      'settings': 'tab_settings'
    };
    return {
      layoutVersion: LAYOUT_VERSION,
      tabs: oldOrder.map((tabId, idx) => ({
        id: `tab-${idx + 1}`,
        name: '',
        nameKey: nameKeys[tabId] || `default_tab_${idx + 1}`,
        modules: mapping[tabId] || []
      })),
      activeTabId: 'tab-1'
    };
  }
  return getDefaultTabLayout();
}

/**
 * 保存标签页布局到 storage
 */
async function saveTabLayout(layout) {
  const { settings } = await chrome.storage.local.get('settings');
  settings.tabLayout = layout;
  // 清除旧版 tabOrder
  delete settings.tabOrder;
  await chrome.storage.local.set({ settings });
}

/**
 * 获取标签页显示名称（优先用户自定义名称，其次 i18n 默认名称）
 */
function getTabDisplayName(tab) {
  if (tab.name && tab.name.trim()) {
    return tab.name.trim();
  }
  if (tab.nameKey) {
    return I18N.t(tab.nameKey);
  }
  return 'Tab';
}

/**
 * 构建标签页布局：从 #modules-pool 读取模块，动态生成标签栏和内容
 * 注意：二次调用时需先将所有模块归还到 #modules-pool，再重新分配
 */
function buildTabLayout(layout) {
  const tabBar = document.getElementById('tab-bar');
  const wrapper = document.getElementById('tab-content-wrapper');
  const pool = document.getElementById('modules-pool');
  if (!tabBar || !wrapper || !pool) return;

  // 先将所有模块归还到 pool（防止二次调用时丢失模块）
  const allModules = wrapper.querySelectorAll('.module');
  allModules.forEach(moduleEl => {
    pool.appendChild(moduleEl);
  });

  // 清空现有标签栏和内容
  tabBar.innerHTML = '';
  wrapper.innerHTML = '';

  // 为每个标签页创建按钮和面板
  layout.tabs.forEach((tab, index) => {
    // 标签按钮
    const tabBtn = el('button', {
      className: 'tab-btn' + (index === 0 ? ' active' : ''),
      dataset: { tab: tab.id }
    }, getTabDisplayName(tab));
    tabBar.appendChild(tabBtn);

    // 标签面板
    const panel = el('div', {
      className: 'tab-panel' + (index === 0 ? ' active' : ''),
      dataset: { tabPanel: tab.id }
    });
    panel.id = `panel-${tab.id}`;

    // 将模块从 pool 移动到面板
    tab.modules.forEach(moduleId => {
      const moduleEl = pool.querySelector(`[data-module="${moduleId}"]`);
      if (moduleEl) {
        panel.appendChild(moduleEl);
      }
    });

    wrapper.appendChild(panel);
  });
}

/**
 * 切换到指定标签页
 * @param {string} tabId - 标签页 ID
 */
function switchTab(tabId) {
  // 更新标签按钮状态
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  // 更新标签面板状态
  document.querySelectorAll('.tab-panel').forEach(panel => {
    panel.classList.toggle('active', panel.dataset.tabPanel === tabId);
  });
  // M5 修复：如果切换到包含 script-rules 模块的 tab，且有待刷新 flag，触发 loadScriptRules
  // 场景：用户在"Native Host 未安装/版本过旧"提示下点击"查看安装指引"跳转到设置页，
  // 完成安装后切回规则页时，自动刷新规则列表，避免用户手动关闭 popup 重新打开
  if (_pendingScriptRulesRefresh) {
    const scriptRulesModule = document.querySelector(`#panel-${tabId} #module-script-rules`);
    if (scriptRulesModule) {
      _pendingScriptRulesRefresh = false;
      // Minor 修复（v1.4.5）：添加 .catch，避免 loadScriptRules 抛错时阻塞 tab 切换
      loadScriptRules().catch(e => console.warn('ClashOmega: pending script rules refresh failed:', e.message));
    }
  }
}

/**
 * 绑定标签栏点击事件
 */
function bindTabEvents() {
  const tabBarEl = document.getElementById('tab-bar');
  if (!tabBarEl) return;
  tabBarEl.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    switchTab(btn.dataset.tab);
  });
}

/**
 * 切换到包含指定模块的标签页
 */
function switchToModuleTab(moduleId, layout) {
  if (!layout) return;
  const tab = layout.tabs.find(t => t.modules.includes(moduleId));
  if (tab) {
    switchTab(tab.id);
  }
}

// ──── 标签页布局编辑器（设置页） ────

/**
 * 拖拽状态（模块级，跨卡片共享）
 * type: 'tab'（标签页排序） | 'module'（模块移动）
 */
let _layoutDragState = {
  type: null,
  srcEl: null,
  srcTabId: null,
  moduleId: null
};

/**
 * 渲染标签页布局编辑器
 * 每个标签页卡片包含：拖拽手柄 + 名称输入 + 删除按钮 + 可拖拽模块列表
 * 模块项支持拖拽移动到其他标签页（替代下拉框方式）
 */
function renderTabLayoutEditor(layout) {
  const editor = document.getElementById('tab-layout-editor');
  if (!editor) return;
  editor.innerHTML = '';

  layout.tabs.forEach((tab) => {
    const tabCard = el('div', { className: 'tab-layout-tab-card', dataset: { tabId: tab.id } });

    // 标签页头部：拖拽手柄 + 名称输入 + 删除按钮
    const header = el('div', { className: 'tab-layout-tab-header' });
    header.appendChild(el('span', { className: 'tab-layout-drag-handle', title: I18N.t('settings_tab_drag_hint') }, '⠿'));

    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.className = 'md3-text-field tab-layout-name-input';
    nameInput.value = tab.name || '';
    nameInput.placeholder = I18N.t(tab.nameKey || 'default_tab_1') + ` (${I18N.t('settings_tab_name_placeholder')})`;
    nameInput.dataset.tabId = tab.id;
    header.appendChild(nameInput);

    const deleteBtn = el('button', {
      className: 'md3-button md3-button--text tab-layout-delete-btn',
      title: I18N.t('settings_tab_delete'),
      dataset: { tabId: tab.id }
    }, '✕');
    if (layout.tabs.length <= 1) {
      deleteBtn.disabled = true;
    }
    header.appendChild(deleteBtn);

    tabCard.appendChild(header);

    // 模块列表（作为模块拖拽的放置区域）
    const moduleList = el('div', { className: 'tab-layout-module-list', dataset: { tabId: tab.id } });
    tab.modules.forEach(moduleId => {
      const moduleInfo = AVAILABLE_MODULES.find(m => m.id === moduleId);
      if (!moduleInfo) return;

      const moduleItem = el('div', {
        className: 'tab-layout-module-item',
        dataset: { moduleId, fromTab: tab.id }
      });
      // 设置模块锁定：不允许拖拽迁移到其他标签页
      if (moduleId === 'settings') {
        moduleItem.classList.add('locked');
        moduleItem.appendChild(el('span', { className: 'tab-layout-module-lock', title: I18N.t('settings_module_locked') }, '🔒'));
      } else {
        moduleItem.setAttribute('draggable', 'true');
        // 模块拖拽手柄
        moduleItem.appendChild(el('span', { className: 'tab-layout-module-drag-handle', title: I18N.t('settings_module_drag_hint') }, '⠿'));
      }
      moduleItem.appendChild(el('span', { className: 'tab-layout-module-name' }, I18N.t(moduleInfo.nameKey)));

      moduleList.appendChild(moduleItem);
    });

    if (tab.modules.length === 0) {
      moduleList.appendChild(el('div', { className: 'tab-layout-empty-hint' }, I18N.t('settings_tab_empty')));
    }

    tabCard.appendChild(moduleList);
    editor.appendChild(tabCard);
  });

  // 绑定所有拖拽事件
  bindLayoutDragEvents(editor);
}

/**
 * 绑定布局编辑器的拖拽事件
 * 1. 标签页卡片排序：拖拽头部手柄在标签页之间排序
 * 2. 模块移动：拖拽模块项到其他标签页的模块列表
 */
function bindLayoutDragEvents(editor) {
  // ── 标签页手柄 mousedown → 启用卡片 draggable ──
  editor.querySelectorAll('.tab-layout-tab-card').forEach(tabCard => {
    const dragHandle = tabCard.querySelector('.tab-layout-drag-handle');
    if (dragHandle) {
      dragHandle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        tabCard.setAttribute('draggable', 'true');
      });
      dragHandle.addEventListener('mouseup', () => {
        tabCard.removeAttribute('draggable');
      });
    }
  });

  // ── 标签页卡片拖拽事件（排序） ──
  editor.querySelectorAll('.tab-layout-tab-card').forEach(tabCard => {
    tabCard.addEventListener('dragstart', (e) => {
      if (!tabCard.getAttribute('draggable')) {
        e.preventDefault();
        return;
      }
      _layoutDragState.type = 'tab';
      _layoutDragState.srcEl = tabCard;
      tabCard.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'tab:' + tabCard.dataset.tabId);
    });

    tabCard.addEventListener('dragend', () => {
      tabCard.classList.remove('dragging');
      tabCard.removeAttribute('draggable');
      editor.querySelectorAll('.tab-layout-tab-card').forEach(c => c.classList.remove('drag-over'));
      editor.querySelectorAll('.tab-layout-module-list').forEach(l => l.classList.remove('module-drop-target'));
      _layoutDragState.type = null;
      _layoutDragState.srcEl = null;
    });

    tabCard.addEventListener('dragover', (e) => {
      if (_layoutDragState.type === 'tab' && _layoutDragState.srcEl && _layoutDragState.srcEl !== tabCard) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        tabCard.classList.add('drag-over');
      }
    });

    tabCard.addEventListener('dragleave', (e) => {
      if (!tabCard.contains(e.relatedTarget)) {
        tabCard.classList.remove('drag-over');
      }
    });

    tabCard.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      tabCard.classList.remove('drag-over');
      if (_layoutDragState.type === 'tab' && _layoutDragState.srcEl && _layoutDragState.srcEl !== tabCard) {
        const rect = tabCard.getBoundingClientRect();
        const midpoint = rect.top + rect.height / 2;
        if (e.clientY < midpoint) {
          editor.insertBefore(_layoutDragState.srcEl, tabCard);
        } else {
          editor.insertBefore(_layoutDragState.srcEl, tabCard.nextSibling);
        }
      }
    });
  });

  // ── 模块项拖拽事件（移动到其他标签页） ──
  editor.querySelectorAll('.tab-layout-module-item').forEach(moduleItem => {
    moduleItem.addEventListener('dragstart', (e) => {
      _layoutDragState.type = 'module';
      _layoutDragState.srcEl = moduleItem;
      _layoutDragState.srcTabId = moduleItem.dataset.fromTab;
      _layoutDragState.moduleId = moduleItem.dataset.moduleId;
      moduleItem.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', 'module:' + moduleItem.dataset.moduleId);
      e.stopPropagation(); // 防止触发标签页拖拽
    });

    moduleItem.addEventListener('dragend', () => {
      moduleItem.classList.remove('dragging');
      editor.querySelectorAll('.tab-layout-module-list').forEach(l => l.classList.remove('module-drop-target'));
      _layoutDragState.type = null;
      _layoutDragState.srcEl = null;
      _layoutDragState.srcTabId = null;
      _layoutDragState.moduleId = null;
    });
  });

  // ── 模块列表作为放置区域（接收模块拖拽） ──
  editor.querySelectorAll('.tab-layout-module-list').forEach(moduleList => {
    moduleList.addEventListener('dragover', (e) => {
      if (_layoutDragState.type === 'module') {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        moduleList.classList.add('module-drop-target');
      }
    });

    moduleList.addEventListener('dragleave', (e) => {
      if (!moduleList.contains(e.relatedTarget)) {
        moduleList.classList.remove('module-drop-target');
      }
    });

    moduleList.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      moduleList.classList.remove('module-drop-target');
      if (_layoutDragState.type !== 'module' || !_layoutDragState.srcEl) return;

      const targetTabId = moduleList.dataset.tabId;
      const sourceTabId = _layoutDragState.srcTabId;

      // 移除目标列表的空提示
      const emptyHint = moduleList.querySelector('.tab-layout-empty-hint');
      if (emptyHint) emptyHint.remove();

      // 计算插入位置（基于鼠标 Y 坐标）
      const items = Array.from(moduleList.querySelectorAll('.tab-layout-module-item'));
      let insertBefore = null;
      for (const item of items) {
        if (item === _layoutDragState.srcEl) continue;
        const rect = item.getBoundingClientRect();
        if (e.clientY < rect.top + rect.height / 2) {
          insertBefore = item;
          break;
        }
      }

      // 更新 fromTab 数据属性
      _layoutDragState.srcEl.dataset.fromTab = targetTabId;

      if (insertBefore) {
        moduleList.insertBefore(_layoutDragState.srcEl, insertBefore);
      } else {
        moduleList.appendChild(_layoutDragState.srcEl);
      }

      // 如果源标签页变空了，添加空提示
      if (sourceTabId !== targetTabId) {
        const sourceList = editor.querySelector(`.tab-layout-module-list[data-tab-id="${sourceTabId}"]`);
        if (sourceList && sourceList.querySelectorAll('.tab-layout-module-item').length === 0) {
          sourceList.appendChild(el('div', { className: 'tab-layout-empty-hint' }, I18N.t('settings_tab_empty')));
        }
      }
    });
  });
}

/**
 * 从编辑器 DOM 读取当前布局（包含标签页顺序和模块分配）
 */
function readTabLayoutFromEditor() {
  const editor = document.getElementById('tab-layout-editor');
  if (!editor) return null;

  const tabs = [];
  const tabCards = editor.querySelectorAll('.tab-layout-tab-card');

  tabCards.forEach((card, index) => {
    const tabId = card.dataset.tabId;
    const nameInput = card.querySelector('.tab-layout-name-input');
    const name = nameInput ? nameInput.value.trim() : '';

    // 读取模块列表（按 DOM 顺序）
    const modules = [];
    card.querySelectorAll('.tab-layout-module-item').forEach(item => {
      modules.push(item.dataset.moduleId);
    });

    // 保留原有 nameKey
    const existingTab = window._currentTabLayout?.tabs.find(t => t.id === tabId);
    tabs.push({
      id: tabId,
      name: name,
      nameKey: existingTab?.nameKey || `default_tab_${index + 1}`,
      modules
    });
  });

  return {
    layoutVersion: LAYOUT_VERSION,
    tabs,
    activeTabId: window._currentTabLayout?.activeTabId || (tabs.length > 0 ? tabs[0].id : '')
  };
}

/**
 * 绑定标签页布局编辑器事件（添加/删除/重命名）
 * 拖拽事件已在 bindLayoutDragEvents 中绑定
 */
function bindTabLayoutEditorEvents(layout) {
  const editor = document.getElementById('tab-layout-editor');
  const addBtn = document.getElementById('tab-add-btn');
  const resetBtn = document.getElementById('tab-layout-reset');
  if (!editor) return;

  window._currentTabLayout = JSON.parse(JSON.stringify(layout));

  // 标签页名称变化（实时更新内存布局）
  editor.addEventListener('input', (e) => {
    if (e.target.classList.contains('tab-layout-name-input')) {
      const tabId = e.target.dataset.tabId;
      const tab = window._currentTabLayout.tabs.find(t => t.id === tabId);
      if (tab) {
        tab.name = e.target.value;
      }
    }
  });

  // 删除标签页
  editor.addEventListener('click', (e) => {
    if (e.target.classList.contains('tab-layout-delete-btn')) {
      const tabId = e.target.dataset.tabId;
      if (window._currentTabLayout.tabs.length <= 1) {
        showToast(I18N.t('settings_tab_delete_last'), 'warn');
        return;
      }
      const tabIdx = window._currentTabLayout.tabs.findIndex(t => t.id === tabId);
      if (tabIdx < 0) return;
      const tab = window._currentTabLayout.tabs[tabIdx];

      // 将该标签页的模块移到第一个其他标签页
      const otherTab = window._currentTabLayout.tabs.find(t => t.id !== tabId);
      if (otherTab && tab.modules.length > 0) {
        otherTab.modules.push(...tab.modules);
      }

      window._currentTabLayout.tabs.splice(tabIdx, 1);

      if (window._currentTabLayout.activeTabId === tabId) {
        window._currentTabLayout.activeTabId = window._currentTabLayout.tabs[0].id;
      }

      renderTabLayoutEditor(window._currentTabLayout);
    }
  });

  // 添加标签页
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      const newTabId = `tab-${Date.now()}`;
      window._currentTabLayout.tabs.push({
        id: newTabId,
        name: '',
        nameKey: 'settings_tab_new',
        modules: []
      });
      renderTabLayoutEditor(window._currentTabLayout);
    });
  }

  // 恢复默认布局
  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      window._currentTabLayout = getDefaultTabLayout();
      renderTabLayoutEditor(window._currentTabLayout);
    });
  }
}

// ──── 面板缩放比例系统 ────

/**
 * 应用缩放比例到 :root
 * @param {number} scale - 缩放百分比（80-150）
 */
function applyZoom(scale) {
  const zoomScale = Math.max(80, Math.min(150, scale)) / 100;
  document.documentElement.style.setProperty('--zoom-scale', zoomScale);
  const zoomValueEl = document.getElementById('zoom-value');
  if (zoomValueEl) {
    zoomValueEl.textContent = `${scale}%`;
  }
  const zoomSliderEl = document.getElementById('zoom-slider');
  if (zoomSliderEl && parseInt(zoomSliderEl.value) !== scale) {
    zoomSliderEl.value = scale;
  }
}

/**
 * 获取缩放比例设置
 */
async function getZoomScale() {
  const { settings } = await chrome.storage.local.get('settings');
  return settings?.zoomScale || 100;
}

/**
 * 保存缩放比例
 */
async function saveZoomScale(scale) {
  const { settings } = await chrome.storage.local.get('settings');
  settings.zoomScale = scale;
  await chrome.storage.local.set({ settings });
}

// ──── 域名匹配检测算法 ────

function findMatchingRules(domain, rules) {
  const matched = [];
  const domainLower = domain.toLowerCase();

  rules.forEach((rule, index) => {
    let isMatch = false;
    const payload = (rule.payload || '').toLowerCase();
    const type = normalizeRuleType(rule.type);

    switch (type) {
      case 'DOMAIN':
        isMatch = domainLower === payload;
        break;
      case 'DOMAINSUFFIX':
        isMatch = domainLower === payload || domainLower.endsWith('.' + payload);
        break;
      case 'DOMAINKEYWORD':
        isMatch = domainLower.includes(payload);
        break;
      case 'GEOSITE':
        isMatch = domainLower.includes(payload);
        break;
      case 'RULESET':
        isMatch = false;
        break;
      case 'MATCH':
        isMatch = true;
        break;
      default:
        if (payload) {
          isMatch = domainLower.includes(payload);
        }
        break;
    }
    if (isMatch) {
      matched.push({ index, type: rule.type, payload: rule.payload, proxy: rule.proxy });
    }
  });
  return matched;
}

function findMatchingRulesFromConnections(domain, connections, rules) {
  const matched = [];
  const domainLower = domain.toLowerCase();
  const seen = new Set();

  for (const conn of connections) {
    const rawHost = (conn.metadata && (conn.metadata.host || conn.metadata.sniffHost)) || '';
    const host = rawHost.toLowerCase();
    if (!host) continue;

    const exactMatch = host === domainLower;
    const hostIsSubdomain = domainLower.length > host.length && domainLower.endsWith('.' + host);
    const domainIsSubdomain = host.length > domainLower.length && host.endsWith('.' + domainLower);

    if (!exactMatch && !hostIsSubdomain && !domainIsSubdomain) {
      continue;
    }

    const ruleType = conn.rule || '';
    const rulePayload = conn.rulePayload || '';
    const proxy = (conn.chains && conn.chains.length > 0) ? conn.chains[conn.chains.length - 1] : '';

    const dedupKey = ruleType + '|' + rulePayload;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    let ruleIndex = -1;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      const rType = normalizeRuleType(r.type);
      const cType = normalizeRuleType(ruleType);
      if (rType === cType && (r.payload || '').toLowerCase() === rulePayload.toLowerCase()) {
        ruleIndex = i;
        break;
      }
    }

    matched.push({
      index: ruleIndex >= 0 ? ruleIndex : 0,
      type: ruleType,
      payload: rulePayload,
      proxy: proxy
    });
  }

  return matched;
}

// ──── 批量检测：智能域名分组 ────

function smartGroupDomains(domains) {
  const groups = new Map();

  domains.forEach(d => {
    const parts = d.hostname.split('.');
    let suffix, isWildcard;

    if (parts.length >= 3) {
      suffix = parts.slice(-2).join('.');
      isWildcard = true;
    } else {
      suffix = d.hostname;
      isWildcard = false;
    }

    if (!groups.has(suffix)) {
      groups.set(suffix, { suffix, domains: [], isWildcard });
    }
    groups.get(suffix).domains.push(d);
  });

  const suggestions = [];
  groups.forEach(group => {
    const g = group;
    if (g.domains.length >= 2 && g.isWildcard) {
      suggestions.push({
        suggested: '*.' + g.suffix,
        type: 'DOMAIN-SUFFIX',
        hostnames: g.domains.map(d => d.hostname),
        count: g.domains.length
      });
    } else {
      g.domains.forEach(d => {
        suggestions.push({
          suggested: d.hostname,
          type: 'DOMAIN-SUFFIX',
          hostnames: [d.hostname],
          count: 1
        });
      });
    }
  });

  return suggestions;
}

// ──── 渲染函数 ────

function refreshAllI18n() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.getAttribute('data-i18n');
    if (el.tagName === 'OPTION') {
      el.textContent = I18N.t(key);
    } else if (!el.hasAttribute('data-i18n-preserve')) {
      // v1.4.9：处理所有标签（原白名单 BUTTON/SPAN/H3/LABEL 漏掉 DIV/P/TD 等，
      // popup.html 里 25 处 data-i18n 永远不会被翻译；有 preserve 标记的仍跳过）
      el.textContent = I18N.t(key);
    }
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.getAttribute('data-i18n-placeholder');
    el.placeholder = I18N.t(key);
  });
  document.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.getAttribute('data-i18n-title');
    el.title = I18N.t(key);
  });
}

function renderModeSwitch(currentMode) {
  const buttons = document.querySelectorAll('#mode-switch button');
  buttons.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.mode === currentMode);
  });
}

/**
 * 渲染 Clash 远程管理按钮组的选中状态
 * @param {string} clashMode - 'rule' | 'global' | 'direct'
 */
function renderClashRemoteMode(clashMode) {
  const buttons = document.querySelectorAll('#clash-mode-switch button');
  buttons.forEach(btn => {
    btn.classList.toggle('active', btn.dataset.clashMode === clashMode);
  });
}

/**
 * 控制 Clash 远程管理模块的显示/隐藏
 * 仅当用户在设置中启用 clashRemoteEnabled 时显示
 * @param {boolean} enabled - 是否启用
 */
function setClashRemoteModuleVisible(enabled) {
  const module = document.getElementById('module-clash-remote');
  if (module) {
    module.style.display = enabled ? '' : 'none';
  }
}

function renderClashStatus(running, config, proxyPort, layout) {
  const dot = document.getElementById('clash-status-dot');
  const text = document.getElementById('clash-status-text');
  const dashboardBtn = document.getElementById('web-dashboard-btn');

  // ★ 方案 I1：running=null 表示异步加载中，显示橙色加载状态
  // 与 system-proxy 加载中视觉一致，避免 popup 打开瞬间红色状态点闪烁
  if (running === null || running === undefined) {
    dot.className = 'status-dot status-dot--warn';
    text.textContent = I18N.t('clash_status_loading');
    text.style.cursor = 'default';
    text.title = '';
    text.onclick = null;
    if (dashboardBtn) dashboardBtn.style.display = 'none';
    return;
  }

  if (running && config) {
    dot.className = 'status-dot status-dot--on';
    text.textContent = `${I18N.t('clash_connected')} | ${I18N.t('clash_proxy_port')} ${proxyPort}`;
    text.style.cursor = 'default';
    text.title = '';
    text.onclick = null;
    if (dashboardBtn) dashboardBtn.style.display = '';
  } else {
    dot.className = 'status-dot status-dot--off';
    text.textContent = I18N.t('clash_not_running') + ' — ' + I18N.t('settings_title');
    text.style.cursor = 'pointer';
    text.title = I18N.t('settings_title');
    text.onclick = () => switchToModuleTab('settings', layout);
    if (dashboardBtn) dashboardBtn.style.display = 'none';
  }
}

// 控制台面板预设 URL 模板（占位符 %host / %port / %secret 运行时被实际值替换）
const DASHBOARD_PRESETS = {
  metacubexd: 'https://metacubex.github.io/metacubexd/#/setup?http=true&hostname=%host&port=%port&secret=%secret',
  yacd:       'https://yacd.metacubex.one/?hostname=%host&port=%port&secret=%secret',
  zashboard:  'https://board.zash.run.place/#/setup?http=true&hostname=%host&port=%port&secret=%secret'
};

/**
 * 打开网页控制台面板
 * 从 settings 读取 dashboardType 选择预设，或使用 dashboardCustomUrl 自定义模板；
 * 用 Clash API 的 hostname/port/secret 替换占位符后在新标签页打开。
 */
async function openWebDashboard() {
  const { settings } = await chrome.storage.local.get('settings');
  const apiUrl = settings?.clashApiUrl || 'http://127.0.0.1:9090';
  const secret = settings?.clashSecret || '';

  let hostname = '127.0.0.1';
  let port = '9090';
  try {
    const url = new URL(apiUrl);
    hostname = url.hostname;
    port = url.port || '9090';
  } catch {
    // URL 解析失败时使用默认值
  }

  // 选择模板：custom → dashboardCustomUrl；其他 → 预设
  const type = settings?.dashboardType || 'metacubexd';
  let template = DASHBOARD_PRESETS[type];
  if (type === 'custom') {
    template = (settings?.dashboardCustomUrl || '').trim();
    // 自定义 URL 为空时回退到 metacubexd，避免打开空白页
    if (!template) template = DASHBOARD_PRESETS.metacubexd;
  }
  // 预设值查不到（如类型名错误）也回退到 metacubexd
  if (!template) template = DASHBOARD_PRESETS.metacubexd;

  // v1.4.9 修复（Major）：secret 不再拼进第三方域名的 URL
  // 原实现把 Clash API 的 secret 以明文放进 metacubexd / yacd / zashboard（均为公网第三方）
  // 的 URL 查询串 → secret 随 URL 进入浏览器历史、Referer 头与第三方服务器日志。
  // 现在：secret 留空，由用户在面板内自行填写（面板与内核同机时才需要）。
  const dashboardUrl = template
    .replace(/%host/g, encodeURIComponent(hostname))
    .replace(/%port/g, encodeURIComponent(port))
    .replace(/%secret/g, '');
  chrome.tabs.create({ url: dashboardUrl });
}

function renderSystemProxyStatus(sysProxy) {
  const dot = document.getElementById('system-proxy-dot');
  const text = document.getElementById('system-proxy-text');

  // ★ 方案 I1（v1.4.2）：sysProxy 为 null 表示异步加载中，显示橙色"加载中..."
  // 用 status-dot--warn（橙色 #FF9800）而非 status-dot--off（红色 #F44336），
  // 加载中属于过渡状态而非错误状态，视觉语义更准确
  if (sysProxy === null || sysProxy === undefined) {
    dot.className = 'status-dot status-dot--warn';
    text.textContent = I18N.t('system_proxy_loading');
    text.title = '';
    return;
  }

  // Native Host 未安装/不可用时，显示 Null（用户需求：未导入 native-host 应显示为 Null）
  if (sysProxy && sysProxy.nativeHostAvailable === false) {
    dot.className = 'status-dot status-dot--off';
    text.textContent = I18N.t('system_proxy_null');
    text.title = I18N.t('native_host_not_installed_hint');
    return;
  }

  if (!sysProxy || !sysProxy.success) {
    dot.className = 'status-dot status-dot--off';
    text.textContent = I18N.t('system_proxy_unknown');
    return;
  }

  // 清除可能存在的 title 提示
  text.title = '';

  // 浏览器代理模式（通过 chrome.proxy.settings.get() 获取）
  if (sysProxy.browserMode) {
    switch (sysProxy.browserMode) {
      case 'system':
        dot.className = 'status-dot status-dot--warn';
        text.textContent = I18N.t('system_proxy_follow_system');
        return;
      case 'direct':
        dot.className = 'status-dot status-dot--on';
        text.textContent = I18N.t('system_proxy_direct');
        return;
      case 'fixed_servers':
        dot.className = 'status-dot status-dot--warn';
        text.textContent = sysProxy.proxyServer
          ? `${I18N.t('system_proxy_proxy')} (${sysProxy.proxyServer})`
          : I18N.t('system_proxy_proxy');
        return;
      case 'pac_script':
      case 'auto_detect':
        dot.className = 'status-dot status-dot--warn';
        text.textContent = `${I18N.t('system_proxy_pac')} (${sysProxy.autoConfigUrl || 'WPAD'})`;
        return;
    }
  }

  // Native Host 返回的系统级代理状态
  if (sysProxy.autoConfigUrl) {
    dot.className = 'status-dot status-dot--warn';
    text.textContent = `${I18N.t('system_proxy_pac')} (${sysProxy.autoConfigUrl})`;
    return;
  }

  if (sysProxy.proxyEnable && sysProxy.proxyServer) {
    dot.className = 'status-dot status-dot--warn';
    text.textContent = `${I18N.t('system_proxy_proxy')} (${sysProxy.proxyServer})`;
    return;
  }

  dot.className = 'status-dot status-dot--on';
  text.textContent = I18N.t('system_proxy_direct');
}

/**
 * 异步加载系统代理状态（方案 I1）
 *
 * ★ v1.4.2 性能优化（方案 I1）：原 getStatus 内同步调用 getSystemProxyStatus（500-1000ms）
 * 阻塞主页加载。现改为独立 action 异步调用，主页秒开，"系统代理"栏加载完后异步更新。
 *
 * 调用时机：
 * 1. DOMContentLoaded 主页加载时立即触发（与 statusPromise 并行）— 显示"加载中..."
 * 2. 5 秒轮询时同步刷新 — 保留上次状态，避免闪烁
 * 3. 模式切换后刷新（refreshPopupStatus 内）— 保留上次状态，避免闪烁
 *
 * 函数立即将"系统代理"栏设为"加载中..."（仅首次），异步请求完成后调用 renderSystemProxyStatus 渲染真实状态。
 * 轮询刷新时（_lastSysProxy !== null）不显示"加载中..."，避免每 5 秒状态点闪烁。
 */
let _lastSysProxy = null;  // 记录上次系统代理状态，轮询时保留避免闪烁

async function loadSystemProxyStatus() {
  // 首次加载（_lastSysProxy === null）显示"加载中..."
  // 轮询刷新（_lastSysProxy !== null）保留上次状态，等数据返回后直接更新
  if (_lastSysProxy === null) {
    renderSystemProxyStatus(null);
  }
  try {
    const sysProxy = await sendToBackground({ action: 'getSystemProxyStatus' });
    _lastSysProxy = sysProxy;
    renderSystemProxyStatus(sysProxy);
  } catch (e) {
    console.warn('ClashOmega: loadSystemProxyStatus failed:', e.message);
    const errProxy = { success: false, error: e.message };
    _lastSysProxy = errProxy;
    renderSystemProxyStatus(errProxy);
  }
}

/**
 * 异步加载客户端类型（方案 J1）
 *
 * ★ v1.4.2 性能优化（方案 J1）：原 getStatus 内同步调用 detectClashClient（500-1000ms）
 * 阻塞 Clash 状态点渲染。现改为独立 action 异步调用，Clash 状态点与系统代理同时出。
 *
 * 调用时机：
 * 1. DOMContentLoaded 主页加载时立即触发（与 statusPromise 并行）
 * 2. 5 秒轮询时同步刷新
 *
 * 函数立即返回（不显示加载中），异步请求完成后调用 updateClientTypeUI 渲染 UI 降级。
 * 注意：statusPromise 返回的 clientType=null 时不触发 UI 降级，等本函数返回后才应用。
 */
let _lastClientType = null;  // 记录上次客户端类型，轮询时比对避免重复 updateClientTypeUI

async function loadClientType() {
  try {
    const result = await sendToBackground({ action: 'detectClient' });
    // 客户端类型变化时才重新渲染 UI 降级，避免重复 updateClientTypeUI 触发规则重载
    if (_lastClientType !== result.clientType) {
      _lastClientType = result.clientType;
      updateClientTypeUI(result.clientType, result.fileOperationSupported);
    }
  } catch (e) {
    console.warn('ClashOmega: loadClientType failed:', e.message);
  }
}

function getPolicyClass(proxy) {
  const lower = (proxy || '').toLowerCase();
  if (lower === 'proxy') return 'rule-policy--proxy';
  if (lower === 'direct') return 'rule-policy--direct';
  if (lower === 'reject' || lower === 'drop') return 'rule-policy--reject';
  return 'rule-policy--group';
}

function resolveFinalProxy(proxyName, proxies) {
  const lower = (proxyName || '').toLowerCase();
  if (lower === 'direct') return { name: 'DIRECT', class: 'rule-policy--direct' };
  if (lower === 'reject' || lower === 'drop') return { name: 'REJECT', class: 'rule-policy--reject' };

  if (!proxies || !proxyName) {
    return { name: proxyName || 'DIRECT', class: getPolicyClass(proxyName) };
  }

  let current = proxyName;
  const visited = new Set();
  for (let i = 0; i < 5; i++) {
    if (visited.has(current)) break;
    visited.add(current);

    const lowerCurrent = current.toLowerCase();
    if (lowerCurrent === 'direct') return { name: 'DIRECT', class: 'rule-policy--direct' };
    if (lowerCurrent === 'reject' || lowerCurrent === 'drop') return { name: 'REJECT', class: 'rule-policy--reject' };

    if (current.includes('自动选择') || /auto/i.test(current)) {
      return { name: '自动选择', class: 'rule-policy--proxy' };
    }

    const proxy = proxies[current];
    if (!proxy || !proxy.now) break;
    current = proxy.now;
  }

  const lowerFinal = current.toLowerCase();
  if (lowerFinal === 'direct') return { name: 'DIRECT', class: 'rule-policy--direct' };
  if (lowerFinal === 'reject' || lowerFinal === 'drop') return { name: 'REJECT', class: 'rule-policy--reject' };
  if (current.includes('自动选择') || /auto/i.test(current)) return { name: '自动选择', class: 'rule-policy--proxy' };

  return { name: current, class: 'rule-policy--group' };
}

function normalizeRuleType(type) {
  return (type || '').toUpperCase().replace(/-/g, '');
}

function isDomainRule(type) {
  const t = normalizeRuleType(type);
  return t === 'DOMAIN' || t === 'DOMAINSUFFIX' || t === 'DOMAINKEYWORD';
}

/**
 * 渲染域名匹配检测结果（S-001 修复：使用 DOM API 替代 innerHTML）
 */
function renderDomainRuleCheck(domain, matchedRules, proxies) {
  document.getElementById('current-domain').textContent = domain;
  const matchedEl = document.getElementById('domain-check-matched');
  const notMatchedEl = document.getElementById('domain-check-not-matched');

  matchedEl.innerHTML = '';
  notMatchedEl.style.display = 'none';

  if (matchedRules.length === 0) {
    notMatchedEl.style.display = 'block';
    return;
  }

  const rule = matchedRules[0];
  const div = document.createElement('div');
  div.className = 'matched-rule-item';

  const finalProxy = resolveFinalProxy(rule.proxy, proxies);
  const ruleStr = `${rule.type},${rule.payload},${rule.proxy}`;
  const canDelete = isDomainRule(rule.type);

  let scriptFlag = '0';
  if (canDelete && window._scriptRulesWithSource) {
    const found = window._scriptRulesWithSource.find(
      item => item.rule.toLowerCase() === ruleStr.toLowerCase()
    );
    if (found) {
      scriptFlag = found.source === 'JS' ? '1' : '0';
    }
  }

  // 使用 DOM API 安全创建子元素（防止 XSS）
  div.appendChild(el('span', { className: 'rule-index' }, `#${rule.index + 1}`));
  div.appendChild(el('span', { className: 'rule-type-tag' }, rule.type));
  div.appendChild(el('span', { className: 'rule-payload' }, rule.payload || '—'));
  div.appendChild(el('span', { className: 'rule-group-name', title: rule.proxy }, rule.proxy));
  div.appendChild(el('span', { className: `rule-policy ${finalProxy.class}`, title: finalProxy.name }, finalProxy.name));

  if (canDelete) {
    const btn = el('button', {
      className: 'rule-delete-btn',
      title: I18N.t('rule_delete'),
      dataset: { rule: ruleStr, script: scriptFlag }
    }, '✕');
    btn.setAttribute('data-i18n-title', 'rule_delete');
    div.appendChild(btn);
  }

  matchedEl.appendChild(div);
}

/**
 * 渲染规则列表（S-001 修复：使用 DOM API 替代 innerHTML）
 * 支持搜索过滤：根据 #builtin-rule-search 的值过滤显示
 */
function renderRuleList(rules, proxies) {
  const listEl = document.getElementById('rule-list');
  const countEl = document.getElementById('rule-count');
  const builtinRules = rules.filter(r => !isDomainRule(r.type));

  // 保存完整规则列表供搜索使用
  window._builtinRules = builtinRules;
  window._builtinRulesProxies = proxies;

  // 获取搜索词
  const searchInput = document.getElementById('builtin-rule-search');
  const searchTerm = searchInput ? searchInput.value.trim().toLowerCase() : '';

  // 根据搜索词过滤
  const filteredRules = searchTerm
    ? builtinRules.filter(r => `${r.type},${r.payload},${r.proxy}`.toLowerCase().includes(searchTerm))
    : builtinRules;

  // 显示计数（搜索时显示匹配数/总数）
  if (searchTerm) {
    countEl.textContent = `${filteredRules.length}/${builtinRules.length}`;
  } else {
    countEl.textContent = builtinRules.length;
  }

  listEl.innerHTML = '';
  if (builtinRules.length === 0) {
    const empty = el('div', { style: 'color: var(--md-sys-color-on-surface-variant); font: var(--md-typescale-body-small); padding: var(--md-spacing-2) 0;' }, I18N.t('domain_check_not_matched'));
    listEl.appendChild(empty);
    return;
  }

  // 搜索无结果
  if (filteredRules.length === 0) {
    const noResult = el('div', { style: 'color: var(--md-sys-color-on-surface-variant); font: var(--md-typescale-body-small); padding: var(--md-spacing-2) 0;' }, I18N.t('search_no_result'));
    listEl.appendChild(noResult);
    return;
  }

  filteredRules.forEach((rule) => {
    const ruleStr = `${rule.type},${rule.payload},${rule.proxy}`;
    const div = document.createElement('div');
    div.className = 'rule-item';
    const finalProxy = resolveFinalProxy(rule.proxy, proxies);

    div.appendChild(el('span', { className: 'rule-type-tag' }, rule.type));
    div.appendChild(el('span', { className: 'rule-payload', title: ruleStr }, rule.payload || '—'));
    div.appendChild(el('span', { className: 'rule-group-name', title: rule.proxy }, rule.proxy));
    div.appendChild(el('span', { className: `rule-policy ${finalProxy.class}`, title: finalProxy.name }, finalProxy.name));

    listEl.appendChild(div);
  });
}

/**
 * 额外脚本规则：分页状态
 */
let scriptRulePaginationState = {
  currentPage: 1,
  pageSize: 20,
  totalRules: 0,
  allRules: [],
  proxies: null,
  searchTerm: ''
};

/**
 * 获取规则展示模式设置
 */
async function getRuleDisplaySettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return {
    mode: settings?.ruleDisplayMode || 'auto',
    threshold: settings?.rulePageSize || 20
  };
}

/**
 * 判断是否应该使用分页模式
 * auto 模式：规则数达到阈值时使用分页
 */
function shouldUsePagination(ruleCount, mode, threshold) {
  if (mode === 'paginate') return ruleCount > threshold;
  if (mode === 'collapse') return false;
  if (mode === 'expand') return false;
  // auto：达到阈值时分页展示
  return ruleCount >= threshold;
}

/**
 * 判断是否应该使用折叠模式
 * 仅在用户明确选择「折叠展示」时启用；auto 模式不使用折叠，达到阈值直接分页
 */
function shouldUseCollapse(ruleCount, mode, threshold) {
  if (mode === 'collapse') return ruleCount > 0;
  return false;
}

/**
 * 根据搜索词过滤规则
 * @param {Array} rulesWithSource - 规则数组 [{ rule: 'TYPE,payload,proxy', source: 'JS'|'YAML' }]
 * @param {string} searchTerm - 搜索词（匹配类型、payload、代理组）
 * @returns {Array} 过滤后的规则数组
 */
function filterRulesBySearchTerm(rulesWithSource, searchTerm) {
  if (!searchTerm || !searchTerm.trim()) return rulesWithSource;
  const term = searchTerm.trim().toLowerCase();
  return rulesWithSource.filter(({ rule }) => {
    return rule.toLowerCase().includes(term);
  });
}

/**
 * 渲染额外脚本规则列表（支持折叠/分页/搜索展示，适配上千条规则场景）
 */
function renderScriptRules(rulesWithSource, proxies) {
  const listEl = document.getElementById('script-rule-list');
  const countEl = document.getElementById('script-rule-count');
  const emptyEl = document.getElementById('script-rule-empty');
  const needInitEl = document.getElementById('script-rule-need-init');
  const notFoundEl = document.getElementById('script-rule-not-found');
  const toggleBtn = document.getElementById('script-toggle-btn');
  const paginationEl = document.getElementById('script-rule-pagination');
  const sectionEl = document.getElementById('module-script-rules');

  emptyEl.style.display = 'none';
  needInitEl.style.display = 'none';
  notFoundEl.style.display = 'none';
  listEl.innerHTML = '';

  if (!rulesWithSource) {
    return;
  }

  // 保存完整规则到状态
  scriptRulePaginationState.allRules = rulesWithSource;
  scriptRulePaginationState.proxies = proxies;

  // 根据搜索词过滤
  const filteredRules = filterRulesBySearchTerm(rulesWithSource, scriptRulePaginationState.searchTerm);
  scriptRulePaginationState.totalRules = filteredRules.length;

  // 显示总数（搜索时显示匹配数/总数）
  if (scriptRulePaginationState.searchTerm && scriptRulePaginationState.searchTerm.trim()) {
    countEl.textContent = `${filteredRules.length}/${rulesWithSource.length}`;
  } else {
    countEl.textContent = rulesWithSource.length;
  }

  if (rulesWithSource.length === 0) {
    emptyEl.style.display = 'block';
    toggleBtn.style.display = 'none';
    paginationEl.style.display = 'none';
    sectionEl.classList.remove('script-rules-collapsed');
    return;
  }

  // 搜索无结果
  if (filteredRules.length === 0) {
    listEl.appendChild(el('div', { style: 'color: var(--md-sys-color-on-surface-variant); font: var(--md-typescale-body-small); padding: var(--md-spacing-2) 0;' }, I18N.t('search_no_result')));
    toggleBtn.style.display = 'none';
    paginationEl.style.display = 'none';
    sectionEl.classList.remove('script-rules-collapsed');
    return;
  }

  // 异步获取展示模式设置并渲染
  getRuleDisplaySettings().then(({ mode, threshold }) => {
    scriptRulePaginationState.pageSize = threshold;
    const usePagination = shouldUsePagination(filteredRules.length, mode, threshold);
    const useCollapse = shouldUseCollapse(filteredRules.length, mode, threshold);

    // 控制按钮显示
    if (useCollapse) {
      toggleBtn.style.display = 'inline-flex';
      toggleBtn.textContent = I18N.t('script_rules_expand');
      sectionEl.classList.add('script-rules-collapsed');
      paginationEl.style.display = 'none';
    } else if (usePagination) {
      toggleBtn.style.display = 'none';
      paginationEl.style.display = 'flex';
      sectionEl.classList.remove('script-rules-collapsed');
    } else {
      toggleBtn.style.display = 'none';
      paginationEl.style.display = 'none';
      sectionEl.classList.remove('script-rules-collapsed');
    }

    if (usePagination) {
      scriptRulePaginationState.currentPage = 1;
      renderScriptRulesPage(1);
    } else {
      renderScriptRulesAll(filteredRules, proxies);
    }
  });
}

/**
 * 渲染所有规则（不分页）
 */
function renderScriptRulesAll(rulesWithSource, proxies) {
  const listEl = document.getElementById('script-rule-list');
  listEl.innerHTML = '';
  rulesWithSource.forEach(({ rule: ruleStr, source }) => {
    listEl.appendChild(createScriptRuleItem(ruleStr, source, proxies));
  });
}

/**
 * 渲染指定页的规则（基于搜索过滤后的规则）
 */
function renderScriptRulesPage(page) {
  const state = scriptRulePaginationState;
  // 获取过滤后的规则
  const filteredRules = filterRulesBySearchTerm(state.allRules, state.searchTerm);
  const totalPages = Math.max(1, Math.ceil(filteredRules.length / state.pageSize));
  if (page < 1) page = 1;
  if (page > totalPages) page = totalPages;
  state.currentPage = page;

  const start = (page - 1) * state.pageSize;
  const end = Math.min(start + state.pageSize, filteredRules.length);
  const pageRules = filteredRules.slice(start, end);

  const listEl = document.getElementById('script-rule-list');
  listEl.innerHTML = '';
  pageRules.forEach(({ rule: ruleStr, source }) => {
    listEl.appendChild(createScriptRuleItem(ruleStr, source, state.proxies));
  });

  const infoEl = document.getElementById('script-page-info');
  const prevBtn = document.getElementById('script-page-prev');
  const nextBtn = document.getElementById('script-page-next');
  if (infoEl) infoEl.textContent = `${page} / ${totalPages}`;
  if (prevBtn) prevBtn.disabled = (page <= 1);
  if (nextBtn) nextBtn.disabled = (page >= totalPages);
}

/**
 * 创建单个规则项 DOM 元素
 * 两行布局（带边框分组）：
 *   第一行：来源标签 + 规则类型 + 代理组名 + 最终代理
 *   第二行：域名(payload) + 删除按钮
 */
function createScriptRuleItem(ruleStr, source, proxies) {
  const parts = ruleStr.split(',');
  const type = parts[0] || '';
  const payload = parts[1] || '';
  const proxy = parts[2] || '';
  const div = document.createElement('div');
  div.className = 'rule-item rule-item--card';
  const finalProxy = resolveFinalProxy(proxy, proxies);
  const fullRule = `${type},${payload},${proxy}`;

  // 第一行：来源 + 类型 + 代理组名 + 最终代理
  const row1 = el('div', { className: 'rule-item-row rule-item-meta' });
  row1.appendChild(el('span', {
    className: source === 'JS' ? 'rule-source-tag rule-source--js' : 'rule-source-tag rule-source--yaml',
    title: source === 'JS' ? I18N.t('rule_source_js') : I18N.t('rule_source_yaml')
  }, source === 'JS' ? 'JS' : 'YA'));
  row1.appendChild(el('span', { className: 'rule-type-tag' }, type));
  row1.appendChild(el('span', { className: 'rule-group-name', title: proxy }, proxy));
  row1.appendChild(el('span', { className: `rule-policy ${finalProxy.class}`, title: finalProxy.name }, finalProxy.name));
  div.appendChild(row1);

  // 第二行：域名 + 删除按钮
  const row2 = el('div', { className: 'rule-item-row rule-item-payload' });
  row2.appendChild(el('span', { className: 'rule-payload', title: fullRule }, payload || '—'));

  const scriptFlag = source === 'JS' ? '1' : '0';
  const btn = el('button', {
    className: 'rule-delete-btn',
    title: I18N.t('rule_delete'),
    dataset: { rule: fullRule, script: scriptFlag }
  }, '✕');
  btn.setAttribute('data-i18n-title', 'rule_delete');
  // M2 修复（v1.4.6）：创建按钮时读取全局 blocking flag
  // 场景 B/C/D/F 下 renderScriptRuleFailure 设置 _scriptRuleBlocking=true，
  // renderScriptRules 重建列表时新按钮需读取此 flag 设置 disabled，
  // 否则用户仍可点击删除按钮触发 removeRule，M2 修复失效
  if (_scriptRuleBlocking) {
    btn.disabled = true;
  }
  row2.appendChild(btn);
  div.appendChild(row2);

  return div;
}

/**
 * 绑定额外脚本规则的折叠/分页/搜索事件
 */
function bindScriptRulesControls() {
  const toggleBtn = document.getElementById('script-toggle-btn');
  const prevBtn = document.getElementById('script-page-prev');
  const nextBtn = document.getElementById('script-page-next');
  const sectionEl = document.getElementById('module-script-rules');

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const isCollapsed = sectionEl.classList.contains('script-rules-collapsed');
      if (isCollapsed) {
        sectionEl.classList.remove('script-rules-collapsed');
        toggleBtn.textContent = I18N.t('script_rules_collapse');
      } else {
        sectionEl.classList.add('script-rules-collapsed');
        toggleBtn.textContent = I18N.t('script_rules_expand');
      }
    });
  }

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      renderScriptRulesPage(scriptRulePaginationState.currentPage - 1);
    });
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      renderScriptRulesPage(scriptRulePaginationState.currentPage + 1);
    });
  }

  // 脚本规则搜索框
  const scriptSearchInput = document.getElementById('script-rule-search');
  if (scriptSearchInput) {
    let searchTimer = null;
    scriptSearchInput.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        scriptRulePaginationState.searchTerm = e.target.value;
        if (window._scriptRulesWithSource) {
          renderScriptRules(window._scriptRulesWithSource, scriptRulePaginationState.proxies);
        }
      }, 200);
    });
  }

  // 内置规则搜索框
  const builtinSearchInput = document.getElementById('builtin-rule-search');
  if (builtinSearchInput) {
    let searchTimer = null;
    builtinSearchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        if (window._builtinRules && window._builtinRulesProxies) {
          renderRuleList(window._builtinRules, window._builtinRulesProxies);
        }
      }, 200);
    });
  }
}

/**
 * 绑定设置页分组快捷跳转事件
 */
function bindSettingsSubTabEvents() {
  const subTabBar = document.getElementById('settings-sub-tab-bar');
  if (!subTabBar) return;
  subTabBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.settings-sub-tab');
    if (!btn) return;
    const targetSubTab = btn.dataset.subTab;
    // 切换子标签页按钮 active 状态
    subTabBar.querySelectorAll('.settings-sub-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    // 切换子标签页内容面板 active 状态
    const settingsCard = document.getElementById('module-settings');
    settingsCard.querySelectorAll('.settings-sub-tab-content').forEach(panel => {
      panel.classList.toggle('active', panel.dataset.subTabContent === targetSubTab);
    });
  });
}

// M4 修复：loadScriptRules 竞态保护序号
// 每次调用 loadScriptRules 时递增，await 后检查序号是否过期，过期则丢弃响应
let _loadScriptRulesSeq = 0;

// M5 修复：用户点击"查看安装指引"后，等待用户切回规则页时自动刷新
// flag 在 jumpToSettings 中设置为 true，在 switchTab 切换到包含 script-rules 模块的 tab 时触发刷新
let _pendingScriptRulesRefresh = false;

// M2 修复（v1.4.6）：全局 blocking flag，createScriptRuleItem 创建按钮时读取
// renderScriptRuleFailure 设置为 true（场景 B/C/D/F），loadScriptRules 成功路径设置为 false
// 避免渲染时序问题：renderScriptRuleFailure 禁用旧按钮后 renderScriptRules 重建新按钮，
// 若不在创建时读取 blocking flag，新按钮 disabled 默认为 false，防抖锁失效
let _scriptRuleBlocking = false;

// C1+C3 修复（v1.4.6）：统一防抖锁检查辅助函数
// 所有修改 .disabled 的入口都应调用此函数，避免绕过 dataset.lockedByDebounce 防抖锁
// force=true 时跳过防抖锁检查（用于 finally 块强制恢复）
// 场景：5s 轮询触发 loadScriptRules（nativeHostInstalled 跳变 / clientType 变化）时，
// 成功路径直接 addBtn.disabled=false 会绕过防抖锁，导致并发 addRule 损坏 Script.js
function setElementDisabled(el, disabled, force = false) {
  if (!el) return;
  if (!force && el.dataset && el.dataset.lockedByDebounce === '1') return;
  el.disabled = disabled;
}

async function loadScriptRules() {
  // M4 修复：序号机制，防止 6 处调用点（initPopup / 5s 轮询 / addRule / removeRule / batchAdd / initScriptFile）的响应交错
  const seq = ++_loadScriptRulesSeq;
  const [scriptResult, proxiesResult, clashRulesResult] = await Promise.all([
    sendToBackground({ action: 'getScriptRules' }),
    sendToBackground({ action: 'getProxies' }),
    sendToBackground({ action: 'getClashRules' })
  ]);
  // 如果在 await 期间有更新的调用，丢弃当前响应（避免旧响应覆盖新数据）
  // Minor 修复（v1.4.5）：return null 而非对象，调用方按需处理
  // 原返回 { clashRules, proxies } 对象可能让调用方误以为刷新成功，使用 null 明确表示"已丢弃"
  if (seq !== _loadScriptRulesSeq) {
    return null;
  }
  const proxies = proxiesResult.success ? proxiesResult.proxies : null;
  const clashRules = clashRulesResult.success ? clashRulesResult.rules : null;
  // Minor 修复（v1.4.5）：移除变量遮蔽
  // 原 L1728-1729 声明 needInitEl/notFoundEl，L1739-1740 在 else 分支重复声明（var 提升）
  // 改为外层声明一次，else 分支直接复用
  const needInitEl = document.getElementById('script-rule-need-init');
  const notFoundEl = document.getElementById('script-rule-not-found');

  let jsRules = [];
  let jsFileOk = true;
  if (!scriptResult.success) {
    jsFileOk = false;
    renderScriptRuleFailure(scriptResult);
  } else {
    jsRules = scriptResult.rules || [];
    // 成功路径：隐藏所有失败 UI 元素
    const needReinstallEl = document.getElementById('script-rule-need-reinstall');
    const nativeHostMissingEl = document.getElementById('script-rule-native-host-missing');
    // M7 配套：成功路径也要隐藏场景 D 专用元素
    const unsupportedActionEl = document.getElementById('script-rule-unsupported-action');
    [needInitEl, notFoundEl, needReinstallEl, nativeHostMissingEl, unsupportedActionEl].forEach(el => {
      if (el) el.style.display = 'none';
    });
    // M1 修复：成功路径恢复 addRule 相关控件（之前可能在失败场景被禁用）
    // C1+C3 修复（v1.4.6）：改用 setElementDisabled，跳过防抖锁元素
    // 场景：用户点击 addRule 期间 5s 轮询触发 loadScriptRules，成功路径不应覆盖防抖锁
    const addBtn = document.getElementById('quick-add-btn');
    const domainInput = document.getElementById('quick-add-domain');
    const ruleTypeSelect = document.getElementById('quick-add-rule-type');
    const policySelect = document.getElementById('quick-add-policy');
    setElementDisabled(addBtn, false);
    setElementDisabled(domainInput, false);
    setElementDisabled(ruleTypeSelect, false);
    setElementDisabled(policySelect, false);
    // M2 配套修复：成功路径恢复所有 .rule-delete-btn
    // 失败场景 renderScriptRuleFailure 禁用了 .rule-delete-btn，成功时需恢复
    // C1+C3 修复（v1.4.6）：改用 setElementDisabled 跳过防抖锁
    document.querySelectorAll('.rule-delete-btn').forEach(btn => {
      setElementDisabled(btn, false);
    });
    // M2 修复（v1.4.6）：成功路径清除 blocking flag
    _scriptRuleBlocking = false;
  }

  let yamlRules = [];
  if (clashRulesResult.success) {
    const jsRuleSet = new Set(jsRules.map(r => r.toLowerCase()));
    yamlRules = clashRulesResult.rules
      .filter(r => isDomainRule(r.type))
      .map(r => `${r.type},${r.payload},${r.proxy}`)
      .filter(ruleStr => !jsRuleSet.has(ruleStr.toLowerCase()));
  }

  if (!jsFileOk) {
    const merged = yamlRules.map(rule => ({ rule, source: 'YAML' }));
    // 即使 Native Host 失败，也赋值 window._scriptRulesWithSource，确保搜索框可用
    window._scriptRulesWithSource = merged;
    renderScriptRules(merged, proxies);
    // Minor 修复（v1.4.5）：移除重复调用 renderScriptRuleFailure
    // 原实现 L1730 已调用 renderScriptRuleFailure(scriptResult)，L1767 再次调用，重复执行
    // 第一次调用已正确设置 isBlocking + 禁用控件，第二次调用多余
    return { clashRules, proxies };
  }

  const merged = [
    ...jsRules.map(rule => ({ rule, source: 'JS' })),
    ...yamlRules.map(rule => ({ rule, source: 'YAML' }))
  ];
  window._scriptRulesWithSource = merged;
  renderScriptRules(merged, proxies);
  return { clashRules, proxies };
}

function bindScriptInitButton() {
  const initBtnEl = document.getElementById('script-init-btn');
  if (!initBtnEl) return;
  initBtnEl.addEventListener('click', async () => {
    const btn = document.getElementById('script-init-btn');
    // Minor 修复（v1.4.5）：增加防抖锁 + try/finally
    // 原实现 btn.disabled=true 后 await，若 sendToBackground 抛错则 disabled 永不恢复
    if (btn.disabled) return;
    btn.disabled = true;
    let result = null;
    try {
      result = await sendToBackground({ action: 'initScriptFile' });
      if (result && result.success) {
        showToast(I18N.t('script_rules_init_success'), 'success');
        await loadScriptRules();
      } else {
        showToast(I18N.t('script_rules_init_failed') + ': ' + (result?.error || ''), 'error');
      }
    } finally {
      btn.disabled = false;
    }
  });

  // 绑定"查看安装指引"按钮（Native Host 版本过旧 + 未安装两个场景共用）
  // 跳转到设置页，让用户查看 Native Host 安装指引
  const reinstallBtn = document.getElementById('script-reinstall-btn');
  const installGuideBtn = document.getElementById('script-install-guide-btn');
  const jumpToSettings = () => {
    // M1 修复（v1.4.5）：动态查找包含 settings 模块的 tab，移除硬编码 tab-3
    // 原实现硬编码 switchTab('tab-3')，用户自定义布局改了 tab 顺序后跳转失效
    // 修复：优先从 _currentTabLayout 查找包含 'settings' 模块的 tab，找不到才回退 tab-3
    if (typeof switchTab === 'function') {
      const layout = window._currentTabLayout;
      if (layout && Array.isArray(layout.tabs)) {
        const settingsTab = layout.tabs.find(t =>
          Array.isArray(t.modules) && t.modules.includes('settings')
        );
        if (settingsTab) {
          switchTab(settingsTab.id);
        } else {
          // 兜底：用户自定义布局可能删除了 settings 模块，回退到默认 tab-3
          switchTab('tab-3');
        }
      } else {
        // _currentTabLayout 未初始化（极端情况），回退到默认 tab-3
        switchTab('tab-3');
      }
    }
    // M5 修复：设置 flag，用户切回规则页时自动刷新 loadScriptRules
    _pendingScriptRulesRefresh = true;
  };
  if (reinstallBtn) reinstallBtn.addEventListener('click', jumpToSettings);
  if (installGuideBtn) installGuideBtn.addEventListener('click', jumpToSettings);
}

/**
 * 渲染 Script 规则失败分支 UI
 * 根据 scriptResult 的错误类型细分显示不同 UI 元素：
 * - needInit:true → 显示初始化按钮（.js 文件未初始化）
 * - error 含 'unknown action' → 显示"Native Host 版本过旧"指引（不显示初始化按钮）
 * - error 含 'native messaging host' / 'native host not installed' → 显示"Native Host 未安装"指引
 * - error === 'file_op_not_supported' → 显示"不支持文件操作"提示（非 CVR 客户端）
 * - error 含 'host ended' / 'host crashed' / 'native_host_timeout' → 显示"Native Host 进程异常"指引
 * - 其他 → 保守显示初始化按钮（兼容未来错误）
 *
 * M1 修复：场景 B/C/D/F 下禁用 quick-add-btn 及相关输入控件，从源头阻止用户在版本不匹配场景下操作
 * @param {object} scriptResult - getScriptRules 返回值
 */
function renderScriptRuleFailure(scriptResult) {
  const needInitEl = document.getElementById('script-rule-need-init');
  const notFoundEl = document.getElementById('script-rule-not-found');
  const needReinstallEl = document.getElementById('script-rule-need-reinstall');
  const nativeHostMissingEl = document.getElementById('script-rule-native-host-missing');
  // M7 修复（v1.4.5）：场景 D 新增专用元素，原复用 notFoundEl 文案"未找到扩展脚本文件"误导用户
  const unsupportedActionEl = document.getElementById('script-rule-unsupported-action');

  // 隐藏所有失败 UI 元素（避免残留显示）
  [needInitEl, notFoundEl, needReinstallEl, nativeHostMissingEl, unsupportedActionEl].forEach(el => {
    if (el) el.style.display = 'none';
  });

  const err = String(scriptResult?.error || '').toLowerCase();

  // 判定场景类型
  // isBlocking = true 时禁用 addRule 按钮（场景 B/C/D/F：Native Host 不可用或版本不匹配）
  // isBlocking = false 时允许 addRule（场景 A/E：用户可点击初始化后继续添加规则）
  let isBlocking = false;

  if (scriptResult?.needInit) {
    // 场景 A：.js 文件未初始化 → 显示初始化按钮
    if (needInitEl) needInitEl.style.display = 'block';
  } else if (err.includes('unknown action')) {
    // 场景 B：Native Host 版本过旧 → 显示重新安装指引，不显示初始化按钮
    if (needReinstallEl) needReinstallEl.style.display = 'block';
    isBlocking = true;
  } else if (err.includes('native messaging host') || err.includes('native host not installed')) {
    // 场景 C：Native Host 未安装 → 显示安装指引，不显示初始化按钮
    // M2 修复：放宽匹配条件，覆盖 Chromium 各种文案变体（与 L122 保持一致）
    if (nativeHostMissingEl) nativeHostMissingEl.style.display = 'block';
    isBlocking = true;
  } else if (err === 'file_op_not_supported') {
    // 场景 D：非 CVR 客户端 → 显示"不支持文件操作"专用提示
    // M7 修复：原复用 notFoundEl 文案"未找到扩展脚本文件"误导用户，改为专用元素
    // 注：当前 background.js getScriptRules 在非 CVR 时返回 success:true + 空规则列表，
    // 此分支为兼容性兜底（若未来 background.js 改为返回 file_op_not_supported）
    if (unsupportedActionEl) unsupportedActionEl.style.display = 'block';
    isBlocking = true;
  } else if (err.includes('host ended') || err.includes('host crashed') || err === 'native_host_timeout' || err === 'native_host_cooldown' || err === 'native_host_busy') {
    // 场景 F：Native Host 进程崩溃/超时/冷却期/繁忙 → 显示重新安装指引（与场景 B 共用 UI）
    // C2 修复（v1.4.6）：增加 native_host_cooldown（冷却期内拒绝）和 native_host_busy（并发拒绝）
    // 这两种状态都表明 Native Host 不可用，应禁用 addRule 控件
    if (needReinstallEl) needReinstallEl.style.display = 'block';
    isBlocking = true;
  } else {
    // 场景 E：其他未知错误 → 保守显示初始化按钮（兼容未来可能的错误）
    if (needInitEl) needInitEl.style.display = 'block';
  }

  // M1 修复：根据场景启用/禁用 addRule 相关控件
  // C1+C3 修复（v1.4.6）：改用 setElementDisabled，跳过防抖锁元素
  // 场景：addRule 防抖期间 5s 轮询触发 loadScriptRules → renderScriptRuleFailure，
  // 若直接设置 disabled 会覆盖防抖锁
  // 注：isBlocking=true 时跳过防抖锁元素不影响安全（防抖锁元素已 disabled=true）
  //     isBlocking=false 时跳过防抖锁元素，保持防抖锁状态，避免并发 addRule
  const addBtn = document.getElementById('quick-add-btn');
  const domainInput = document.getElementById('quick-add-domain');
  const ruleTypeSelect = document.getElementById('quick-add-rule-type');
  const policySelect = document.getElementById('quick-add-policy');
  setElementDisabled(addBtn, isBlocking);
  setElementDisabled(domainInput, isBlocking);
  setElementDisabled(ruleTypeSelect, isBlocking);
  setElementDisabled(policySelect, isBlocking);

  // M2 修复：isBlocking=true 时禁用所有 .rule-delete-btn
  // 原实现仅禁用 addRule 控件，用户仍可点击删除按钮触发 removeRule
  // 场景 B/C/D/F 下 Native Host 不可用，removeRule 必然失败，禁用避免无效操作
  // C1+C3 修复（v1.4.6）：改用 setElementDisabled 跳过防抖锁
  // M2 核心修复（v1.4.6）：renderScriptRules 重建列表时新按钮 disabled 默认 false，
  //   此处禁用的是即将被重建的旧按钮，因此需要 _scriptRuleBlocking 全局 flag
  //   让 createScriptRuleItem 创建新按钮时读取，否则 M2 修复失效
  document.querySelectorAll('.rule-delete-btn').forEach(btn => {
    setElementDisabled(btn, isBlocking);
  });
  // M2 修复（v1.4.6）：设置全局 blocking flag，供 createScriptRuleItem 创建按钮时读取
  _scriptRuleBlocking = isBlocking;

  document.getElementById('script-rule-count').textContent = '0';
}

function renderLanguageSetting() {
  const select = document.getElementById('language-select');
  select.innerHTML = '';
  I18N.SUPPORTED_LANGS.forEach(lang => {
    const opt = document.createElement('option');
    opt.value = lang;
    opt.textContent = I18N.getLangName(lang);
    if (lang === I18N.getCurrentLang()) opt.selected = true;
    select.appendChild(opt);
  });
}

// ──── 动态加载代理组下拉框 ────

async function populateProxyGroupSelects() {
  const quickAddSelect = document.getElementById('quick-add-policy');
  const batchDetectSelect = document.getElementById('batch-detect-policy');

  [quickAddSelect, batchDetectSelect].forEach(sel => {
    sel.innerHTML = '';
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = I18N.t('quick_add_loading');
    sel.appendChild(opt);
  });

  const result = await sendToBackground({ action: 'getProxies' });
  const proxies = result.proxies || {};

  const groupNames = [];
  Object.entries(proxies).forEach(([name, info]) => {
    if (info.all && info.all.length > 0) {
      groupNames.push(name);
    }
  });

  if (groupNames.length === 0) {
    const fallback = ['Proxy', 'DIRECT', 'REJECT'];
    [quickAddSelect, batchDetectSelect].forEach(sel => {
      sel.innerHTML = '';
      fallback.forEach(name => {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        sel.appendChild(opt);
      });
    });
    return;
  }

  const allOptions = [...groupNames, 'DIRECT', 'REJECT'];

  [quickAddSelect, batchDetectSelect].forEach(sel => {
    sel.innerHTML = '';
    allOptions.forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      sel.appendChild(opt);
    });
  });
}

// ──── 绑定事件 ────

function bindModeSwitchEvents() {
  const modeSwitchEl = document.getElementById('mode-switch');
  if (!modeSwitchEl) return;
  modeSwitchEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    const mode = btn.dataset.mode;
    const result = await sendToBackground({ action: 'setMode', mode });
    if (result.success) {
      renderModeSwitch(mode);
      await initPopup();
    } else {
      const errKey = result?.error === 'clash_not_running'
        ? 'error_clash_not_running'
        : 'error_clash_unreachable';
      showToast(I18N.t(errKey), 'error');
    }
  });

  // Clash 远程管理：切换 Clash 内核代理模式（rule/global/direct）
// 通过 Clash API PATCH /configs 切换，仅影响 Clash 内核，不影响浏览器代理
// 切换成功后 background 自动 closeAllConnections + 刷新当前标签页
// 让浏览器放弃与 Clash 的 keep-alive 连接，新连接按新 mode 走
// 注意：不能提供「重启 Clash」按钮，因为 PUT /configs reload 会重置 mode 到配置文件默认值
document.getElementById('clash-mode-switch')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn || btn.disabled) return;
  const mode = btn.dataset.clashMode;
  const result = await sendToBackground({ action: 'switchClashMode', mode });
  if (result.success) {
    renderClashRemoteMode(mode);
    // 页面会被自动刷新，toast 仅作提示（刷新后 popup 会关闭）
    showToast(I18N.t('clash_remote_switch_success') + ': ' + mode, 'success');
  } else {
    showToast(I18N.t('clash_remote_switch_failed'), 'error');
  }
});
}

/**
 * 绑定快捷添加规则事件（S-001 修复：使用 DOM API 替代 innerHTML）
 *
 * M4 修复（v1.4.5）：拆分事件绑定与状态更新
 * - bindQuickAddRule(domain) 仅更新 input.value，由 initPopup 每次调用
 * - bindQuickAddRuleEvents() 事件绑定只执行一次，由 DOMContentLoaded 调用
 *   原实现每次 initPopup 都 addEventListener，导致重复绑定（用户每切换 tab 回规则页一次，
 *   点击 addBtn 会触发 N 次重复 addRule 请求）
 *
 * C1 修复（v1.4.5）：finally 场景感知
 * - 原实现 finally 无条件恢复 addBtn.disabled=false，覆盖场景 B/C/D/F 的 disabled=true
 *   场景 F（Native Host 崩溃超时）下用户可连续点击触发多个 10s 超时累积
 * - 修复：finally 中仅在 addResult.success 时恢复 disabled=false
 *   失败路径由 loadScriptRules → renderScriptRuleFailure 重新判定场景并设置 disabled
 *
 * M3 修复（v1.4.5）：成功路径调用 loadScriptRules() 替代手动 append
 * - 原实现手动 append div，可能与并发操作冲突导致列表状态不一致
 * - 修复：成功后调用 loadScriptRules() 全量刷新
 *
 * M5 修复（v1.4.5）：失败路径调用 loadScriptRules() 触发场景判定
 * - 原实现失败仅 showToast，不刷新 UI，场景判定状态可能过期
 * - 修复：失败时调用 loadScriptRules() 让 renderScriptRuleFailure 处理场景判定
 */
function bindQuickAddRule(domain) {
  // M4 修复：仅更新 input.value，事件绑定移到 bindQuickAddRuleEvents
  document.getElementById('quick-add-domain').value = domain;
}

// M4 修复：事件绑定函数，由 DOMContentLoaded 调用一次
// 防御性检查 dataset.bound，避免极端情况下重复绑定
function bindQuickAddRuleEvents() {
  const addBtn = document.getElementById('quick-add-btn');
  if (!addBtn) return;
  if (addBtn.dataset.bound === '1') return;
  addBtn.dataset.bound = '1';

  addBtn.addEventListener('click', async (e) => {
    // C1 修复：防抖锁机制，防止用户快速点击触发并发 PowerShell 进程读写 .js 文件
    const btn = e.currentTarget;
    if (btn.disabled) return;
    btn.disabled = true;
    // C3 配套：设置防抖锁标志，setModuleDisabled 跳过此元素
    btn.dataset.lockedByDebounce = '1';
    const originalText = btn.textContent;
    btn.textContent = '...';
    let addResult = null;
    try {
      const inputDomain = document.getElementById('quick-add-domain')?.value?.trim() || '';
      if (!inputDomain) {
        showToast(I18N.t('quick_add_select_policy'), 'error');
        return;
      }
      // v1.4.9 修复（Critical）：域名输入零校验 → JS 注入
      // 原实现仅 .trim()，含双引号/逗号/换行/反斜杠的输入会一路透传到
      // Native Host 写入激活订阅的 script.js（customRules 数组），被 CVR 脚本引擎执行。
      // 此处做上游白名单校验：域名只允许字母数字、点、连字符、下划线、冒号（端口）与通配符前缀
      if (!isValidRuleDomain(inputDomain)) {
        showToast(I18N.t('quick_add_invalid_domain'), 'error');
        return;
      }
      const ruleType = document.getElementById('quick-add-rule-type')?.value;
      const policy = document.getElementById('quick-add-policy')?.value;
      if (!policy) {
        showToast(I18N.t('quick_add_select_policy'), 'error');
        return;
      }
      const rule = `${ruleType},${inputDomain},${policy}`;

      addResult = await sendToBackground({ action: 'addRule', rule });
      if (addResult && addResult.success) {
        showToast(I18N.t('success_rule_added') + ' — ' + I18N.t('rule_restart_hint'), 'success', {
          action: {
            label: I18N.t('restart_clash'),
            callback: triggerRestartClash
          }
        });
        // M3 修复：成功路径调用 loadScriptRules() 全量刷新，替代手动 append
        // 避免与并发操作冲突导致列表状态不一致
        await loadScriptRules();
      } else {
        // 失败时显示失败 toast（不再静默）
        // 优先显示 hint（含升级指引），其次显示 error，最后回退到 Native Host 通信失败
        const errorMsg = addResult?.hint || addResult?.error || '';
        if (errorMsg) {
          showToast(I18N.t('error_rule_add_failed') + ': ' + errorMsg, 'error');
        } else {
          // result 为空或无 error 字段，回退到 showNativeError（兼容原有错误处理）
          showNativeError(addResult, 'error_native_host');
        }
        // M5 修复：失败路径调用 loadScriptRules() 触发场景判定
        // renderScriptRuleFailure 会根据 scriptResult.error 设置 isBlocking
        // 场景 B/C/D/F 下 disabled=true，由 finally 保留；场景 A/E 下 disabled=false
        await loadScriptRules();
      }
    } finally {
      // C1 修复（v1.4.6）：finally 场景感知 + M5 兜底
      // - 成功路径：force 恢复 disabled=false（loadScriptRules 成功路径用 setElementDisabled 跳过防抖锁，
      //   finally 用 force=true 强制恢复，确保按钮可用）
      // - 失败路径：根据 _scriptRuleBlocking 全局 flag 决定
      //   场景 B/C/D/F 下 renderScriptRuleFailure 设置 _scriptRuleBlocking=true，保持禁用
      //   场景 A/E 下 _scriptRuleBlocking=false，恢复按钮允许重试
      //   loadScriptRules 异常或返回 null 时 _scriptRuleBlocking 反映最后一次状态，避免按钮永久禁用
      if (addResult && addResult.success) {
        setElementDisabled(btn, false, true);  // force 恢复（自己设置的防抖锁，可强制覆盖）
      } else {
        // M5 修复：失败路径根据 _scriptRuleBlocking 决定，避免 loadScriptRules 异常/返回 null 时按钮永久禁用
        setElementDisabled(btn, _scriptRuleBlocking, true);  // force 设置（覆盖 try 开头的 disabled=true）
      }
      btn.textContent = originalText;
      // C3 配套：清除防抖锁标志
      btn.dataset.lockedByDebounce = '';
    }
  });
}

/**
 * 绑定域名检测事件（S-001 修复：使用 DOM API 替代 innerHTML）
 */
function bindDomainDetection(tabId) {
  const detectBtn = document.getElementById('batch-detect-btn');
  const summaryEl = document.getElementById('batch-detect-summary');
  const listEl = document.getElementById('batch-detect-domain-list');
  const batchBtn = document.getElementById('batch-detect-batch-btn');
  const actionsEl = document.getElementById('batch-detect-actions');

  let currentSuggestions = [];

  detectBtn.addEventListener('click', async () => {
    // Minor 修复（v1.4.5）：增加防抖锁 + try/finally
    // 原实现 detectBtn.disabled=true 后 await，若 sendToBackground 抛错则 disabled 永不恢复
    if (detectBtn.disabled) return;
    detectBtn.disabled = true;
    const originalText = detectBtn.textContent;
    detectBtn.textContent = '...';
    try {
      const result = await sendToBackground({ action: 'getPageDomains' });
      if (!result || !result.success || !result.domains || result.domains.length === 0) {
        summaryEl.style.display = 'block';
        summaryEl.textContent = `${I18N.t('batch_detect_collected')} 0 ${I18N.t('batch_detect_domains')}`;
        listEl.style.display = 'none';
        actionsEl.style.display = 'none';
        return;
      }

      const suggestions = smartGroupDomains(result.domains);
      currentSuggestions = suggestions;

      summaryEl.style.display = 'block';
      // v1.4.9：截断时如实提示（原实现达到 500 上限后静默丢弃新域名，用户无感知）
      const truncSuffix = result.truncated ? ' ' + I18N.t('batch_detect_truncated_hint') : '';
      summaryEl.textContent = `${I18N.t('batch_detect_collected')} ${result.count} ${I18N.t('batch_detect_domains')}, ${I18N.t('batch_detect_grouped')} ${suggestions.length} ${I18N.t('batch_detect_groups')}${truncSuffix}`;

      listEl.style.display = 'block';
      listEl.innerHTML = '';
      actionsEl.style.display = 'flex';

      suggestions.forEach((s, idx) => {
        const div = document.createElement('div');
        div.className = 'domain-group-item';

        const label = document.createElement('label');
      label.className = 'md3-checkbox';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = s.suggested;
      input.dataset.type = s.type;
      input.dataset.idx = idx;
      label.appendChild(input);

      label.appendChild(el('span', { className: 'domain-suggested' }, s.suggested));

      if (s.count >= 2) {
        label.appendChild(el('span', { className: 'domain-count' }, `${s.count} ${I18N.t('batch_detect_domains')}`));
      } else {
        label.appendChild(el('span', { className: 'domain-type-tag' }, s.type));
      }

      div.appendChild(label);

      if (s.count >= 2) {
        const subList = document.createElement('div');
        subList.className = 'domain-sub-list';
        s.hostnames.forEach(h => {
          subList.appendChild(el('span', { className: 'domain-sub' }, h));
        });
        div.appendChild(subList);
      }

      listEl.appendChild(div);
    });
    } finally {
      // Minor 修复：detectBtn 状态恢复移到 finally，确保异常时也能恢复
      detectBtn.disabled = false;
      detectBtn.textContent = originalText;
    }
  });

  document.getElementById('batch-detect-select-all')?.addEventListener('click', () => {
    listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = true; });
  });

  document.getElementById('batch-detect-deselect-all')?.addEventListener('click', () => {
    listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => { cb.checked = false; });
    actionsEl.style.display = 'none';
    listEl.style.display = 'none';
    summaryEl.style.display = 'none';
    listEl.innerHTML = '';
  });

  batchBtn.addEventListener('click', async () => {
    const checked = listEl.querySelectorAll('input[type="checkbox"]:checked');
    if (checked.length === 0) {
      showToast(I18N.t('batch_detect_select_all'), 'error');
      return;
    }

    const policy = document.getElementById('batch-detect-policy')?.value;
    if (!policy) {
      showToast(I18N.t('quick_add_select_policy'), 'error');
      return;
    }

    const rules = Array.from(checked).map(cb => `${cb.dataset.type},${cb.value},${policy}`);

    // Minor 修复（v1.4.5）：batchBtn 状态恢复移到 finally
    if (batchBtn.disabled) return;
    batchBtn.disabled = true;
    let result = null;
    try {
      result = await sendToBackground({ action: 'batchAddRules', rules });

      if (result && result.success) {
        showToast(`${checked.length} ${I18N.t('success_rules_added')}`, 'success');
        await loadScriptRules();
      } else {
        showNativeError(result, 'error_native_host');
      }
    } finally {
      batchBtn.disabled = false;
    }
  });
}

function bindDomainCheckDeleteEvents() {
  document.getElementById('domain-check-matched')?.addEventListener('click', async (e) => {
    const btn = e.target.closest('.rule-delete-btn');
    if (!btn) return;

    const ruleStr = btn.dataset.rule;
    const isScript = btn.dataset.script === '1';
    // M8 修复（v1.4.5）：增加防抖锁，防止用户快速点击触发并发 removeRule
    if (btn.disabled) return;
    btn.disabled = true;
    // 作用域说明：result 在 try 外声明，finally 中可访问
    let result = null;
    try {
      if (isScript) {
        result = await sendToBackground({ action: 'removeRule', rule: ruleStr, useScript: true });
      } else {
        result = await sendToBackground({ action: 'removeRule', rule: ruleStr, useScript: false });
      }
      if (result && result.success) {
        showToast(I18N.t('success_rule_deleted') + ' — ' + I18N.t('rule_restart_hint'), 'success', {
          action: {
            label: I18N.t('restart_clash'),
            callback: triggerRestartClash
          }
        });
        // M8 撤销（v1.4.6）：恢复 item.remove()
        // v1.4.5 M8 修复基于"loadScriptRules 会重建整个列表"的假设是错误的：
        //   - bindDomainCheckDeleteEvents 处理 #domain-check-matched 列表（域名检测匹配结果）
        //   - loadScriptRules 只刷新 #script-rule-list，不刷新 #domain-check-matched
        //   - 移除 item.remove() 后 domain-check-matched 列表中的删除项不被移除，UI 不一致
        // 保留 loadScriptRules() 用于刷新 script-rule-list（删除规则后脚本规则列表也需更新）
        const item = btn.closest('.rule-item');
        if (item) item.remove();
        await loadScriptRules();
      } else {
        showNativeError(result, 'error_native_host');
      }
    } finally {
      // 失败时恢复按钮（成功时 loadScriptRules 会重建 DOM，原按钮已被替换）
      if (!(result && result.success)) {
        btn.disabled = false;
      }
    }
  });
}

function bindRuleListDeleteEvents() {
  document.body.addEventListener('click', async (e) => {
    const btn = e.target.closest('.rule-delete-btn');
    if (!btn) return;
    // Minor 修复（v1.4.5）：增加防抖锁检查
    if (btn.disabled) return;

    const ruleStr = btn.dataset.rule;
    const isScript = btn.dataset.script === '1';
    const ruleItem = btn.closest('.rule-item');
    if (!ruleItem) return;
    ruleItem.style.opacity = '0.5';
    btn.disabled = true;
    // 作用域说明：result 在 try 外声明，finally 中可访问
    let result = null;
    try {
      if (isScript) {
        result = await sendToBackground({ action: 'removeRule', rule: ruleStr, useScript: true });
      } else {
        result = await sendToBackground({ action: 'removeRule', rule: ruleStr, useScript: false });
      }

      if (result && result.success) {
        showToast(I18N.t('success_rule_deleted') + ' — ' + I18N.t('rule_restart_hint'), 'success', {
          action: {
            label: I18N.t('restart_clash'),
            callback: triggerRestartClash
          }
        });
        ruleItem.remove();
        const countEl = isScript
          ? document.getElementById('script-rule-count')
          : document.getElementById('rule-count');
        countEl.textContent = Math.max(0, parseInt(countEl.textContent) - 1);
        if (isScript && parseInt(countEl.textContent) === 0) {
          document.getElementById('script-rule-empty').style.display = 'block';
        }
      } else {
        showNativeError(result, 'error_native_host');
      }
    } finally {
      // Minor 修复：失败时恢复按钮，成功时按钮已被 ruleItem.remove() 移除
      if (!(result && result.success)) {
        ruleItem.style.opacity = '1';
        btn.disabled = false;
      }
    }
  });
}

/**
 * 绑定设置事件（模块化架构，支持标签页布局编辑器和缩放比例）
 */
function bindSettingsEvents() {
  // 代理地址+端口 → 自动拼接 API URL
  function autoGenerateApiUrl() {
    const host = document.getElementById('settings-api-host')?.value?.trim() || '';
    const port = document.getElementById('settings-api-port')?.value?.trim() || '';
    if (host && port) {
      document.getElementById('settings-api-url').value = `http://${host}:${port}`;
    }
  }

  /**
   * Clash API 地址合法性校验
   * v1.4.9 修复（Major）：此前 API 地址零校验 —— 用户填错主机名后，
   * 扩展会把存储的 secret 作为 Bearer token 发往该主机（凭据外泄）。
   * 现在：只允许 http/https 协议、合法主机名、合法端口，禁止含凭据（user:pass@）的 URL。
   * @param {string} raw - 用户填写的 API 地址
   * @returns {{valid: boolean, url?: string, reason?: string}}
   */
  function validateApiUrl(raw) {
    const value = (raw || '').trim();
    if (!value) return { valid: false, reason: 'empty' };
    let u;
    try {
      u = new URL(value);
    } catch {
      return { valid: false, reason: 'invalid_url' };
    }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return { valid: false, reason: 'invalid_protocol' };
    }
    // 含 userinfo 的 URL 会把凭据混进请求目标，禁止
    if (u.username || u.password) {
      return { valid: false, reason: 'credentials_in_url' };
    }
    if (!u.hostname) return { valid: false, reason: 'invalid_host' };
    // 主机名只允许字母数字、点、连字符（IPv6 冒号由 URL 解析器处理）
    if (!/^[A-Za-z0-9._:-]+$/.test(u.hostname)) {
      return { valid: false, reason: 'invalid_host' };
    }
    if (u.port && !/^\d{1,5}$/.test(u.port)) {
      return { valid: false, reason: 'invalid_port' };
    }
    return { valid: true, url: value };
  }

  // v1.4.9：绑定前判空（渲染中途元素缺失时不再抛 TypeError 中断后续绑定）
  document.getElementById('settings-api-host')?.addEventListener('input', autoGenerateApiUrl);
  document.getElementById('settings-api-port')?.addEventListener('input', autoGenerateApiUrl);

  // 缩放滑块实时预览
  const zoomSlider = document.getElementById('zoom-slider');
  if (zoomSlider) {
    zoomSlider.addEventListener('input', (e) => {
      const scale = parseInt(e.target.value);
      applyZoom(scale);
    });
  }

  // 保存设置（每个子标签页的保存按钮都保存全部设置，保存后保持当前子标签页）
  // v1.4.9：防抖锁 —— 原实现无任何并发防护，双击会并发触发两次 saveSettings
  // （getSettings → 整对象写），且保存失败仍可能提示「已保存」
  document.querySelectorAll('.settings-sub-tab-save').forEach(saveBtn => {
    saveBtn.addEventListener('click', async () => {
      if (saveBtn.disabled) return;
      saveBtn.disabled = true;
      const _saveOriginalText = saveBtn.textContent;
      saveBtn.textContent = '...';
      try {
      // 记录当前 active 子标签页，保存后恢复
      const activeSubTab = document.querySelector('.settings-sub-tab.active');
      const activeSubTabId = activeSubTab?.dataset.subTab || 'connection';

      const currentSettings = await sendToBackground({ action: 'getSettings' });
      const configPath = document.getElementById('settings-config-path')?.value?.trim() || '';
      const theme = document.getElementById('theme-select')?.value;
      const tabLayout = readTabLayoutFromEditor() || getDefaultTabLayout();
      const zoomScale = parseInt(document.getElementById('zoom-slider')?.value) || 100;
      const ruleDisplayMode = document.getElementById('rule-display-mode')?.value;
      const rulePageSize = parseInt(document.getElementById('rule-page-size')?.value) || 20;
      // 控制台面板选择：4 选 1 的 radio，custom 时启用自定义 URL 输入框
      const dashboardRadio = document.querySelector('input[name="dashboard-type"]:checked');
      const dashboardType = dashboardRadio?.value || 'metacubexd';
      const dashboardCustomUrl = document.getElementById('settings-dashboard-custom-url')?.value?.trim() || '';
      // v1.4.12 修复（F2）：接入 validateApiUrl 校验（v1.4.9 定义了但全项目零调用，
      // 非法/外部 URL 连同 secret 一并入库，凭据外泄防线未接线）。
      // 空值视为「未配置 API」放行（与原行为一致）；非法值拒绝保存并提示。
      const rawApiUrl = document.getElementById('settings-api-url')?.value?.trim() || '';
      if (rawApiUrl) {
        const apiUrlCheck = validateApiUrl(rawApiUrl);
        if (!apiUrlCheck.valid) {
          showToast(I18N.t('settings_api_url_invalid'), 'error');
          return; // try/finally 会解锁按钮并恢复文案
        }
      }
      const settings = {
        currentMode: currentSettings.currentMode || 'system',
        clashApiUrl: rawApiUrl,
        clashSecret: document.getElementById('settings-secret')?.value?.trim() || '',
        clashApiHost: document.getElementById('settings-api-host')?.value?.trim() || '',
        clashApiPort: parseInt(document.getElementById('settings-api-port').value) || 9090,
        clashConfigPath: configPath,
        writeToYaml: document.getElementById('settings-write-to-yaml')?.checked,
        disableFallback: document.getElementById('settings-disable-fallback')?.checked,
        clashRemoteEnabled: document.getElementById('settings-clash-remote-enabled')?.checked,
        // clashRemoteMode 不从表单读取（保存设置不切换模式），保留原值
        clashRemoteMode: currentSettings.clashRemoteMode || 'rule',
        dashboardType: dashboardType,
        dashboardCustomUrl: dashboardCustomUrl,
        language: document.getElementById('language-select')?.value,
        theme: theme,
        tabLayout: tabLayout,
        zoomScale: zoomScale,
        ruleDisplayMode: ruleDisplayMode,
        rulePageSize: rulePageSize
      };
      await sendToBackground({ action: 'saveSettings', settings });
      // 清除端口不匹配忽略标志：保存设置意味着配置已变更，需要重新检测端口匹配状态
      await safeSessionRemove('clashApiMismatchIgnored');
      // 应用主题
      applyTheme(theme);
      // 应用缩放
      applyZoom(zoomScale);
      // 重建标签页布局
      buildTabLayout(tabLayout);
      // 重建布局后立即同步 Clash 远程管理模块的显示状态
      // 原因：buildTabLayout 会将模块从 #modules-pool 移到 tab-panel，需重新设置 display
      setClashRemoteModuleVisible(settings.clashRemoteEnabled === true);
      renderClashRemoteMode(settings.clashRemoteMode || 'rule');
      // 切换到设置所在的标签页（保存后保持在设置页）
      const settingsTab = tabLayout.tabs.find(t => t.modules.includes('settings'));
      if (settingsTab) {
        switchTab(settingsTab.id);
      }
      // 恢复子标签页 active 状态
      const subTabBar = document.getElementById('settings-sub-tab-bar');
      if (subTabBar) {
        subTabBar.querySelectorAll('.settings-sub-tab').forEach(b => {
          b.classList.toggle('active', b.dataset.subTab === activeSubTabId);
        });
        document.querySelectorAll('.settings-sub-tab-content').forEach(panel => {
          panel.classList.toggle('active', panel.dataset.subTabContent === activeSubTabId);
        });
      }
      if (configPath) {
        const pathResult = await sendToBackground({ action: 'setConfigPath', path: configPath });
        if (pathResult && pathResult.success) {
          showToast(I18N.t('settings_save') + ' — ' + I18N.t('settings_config_path') + ': ' + configPath, 'success');
        } else {
          showToast(I18N.t('settings_save') + ' — ' + (pathResult?.error || I18N.t('settings_detect_fail')), 'warn');
        }
      } else {
        showToast(I18N.t('settings_save'), 'success');
      }

      // 保存后检测 Clash API 连接状态
      //
      // ★ 关键设计：用 latestStatus 变量贯穿整个流程，避免重复调用 getStatus
      //   原因：回退探测成功后 background 会 cacheActualApiUrl(9097) 写入 session 缓存，
      //         如果再次调用 getStatus，getApiConfig 读到缓存的 9097 作为 baseUrl，
      //         回退探测会排除 9097，导致探测失败 → clashReachableViaFallback=false → 显示红色"无法连接"
      //   解决：回退分支复用阶段2的 statusResult；其他分支（无缓存副作用）才调用 getStatus
      let latestStatus = null;

      // 阶段1：快速检测用户配置的 URL（半秒内反馈）
      const quick = await sendToBackground({ action: 'checkClashConfiguredUrl' });
      if (quick && quick.reachable) {
        // 用户配置的 URL 通，立即弹"已连接"
        showToast(I18N.t('settings_clash_connected'), 'success', { duration: 3000 });
        // 快速检测通过：getStatus 不会走回退探测（clashConfiguredUrlReachable=true），无缓存副作用，安全调用
        latestStatus = await sendToBackground({ action: 'getStatus' });
      } else if (settings.disableFallback === true) {
        // 勾选了"关闭端口错误自动探测"：不尝试其他端口，直接提示无法连接
        showToast(I18N.t('settings_clash_unreachable'), 'warn', { duration: 4000 });
        // disableFallback：getStatus 不会走回退探测（条件不满足），无缓存副作用，安全调用
        latestStatus = await sendToBackground({ action: 'getStatus' });
      } else {
        // 未勾选：用户配置的 URL 不通，立即弹"连接失败，开始尝试其他端口"
        showToast(I18N.t('settings_clash_connecting_fallback'), 'warn', { duration: 3000 });
        // 阶段2：回退探测其他端口
        const statusResult = await sendToBackground({ action: 'getStatus' });
        // ★ 复用 statusResult，不要再次调用 getStatus
        // 回退探测成功时 background 已 cacheActualApiUrl 写入 session 缓存，
        // 再次调用 getStatus 会被缓存污染（baseUrl 变为回退端口，排除后探测失败）
        latestStatus = statusResult;
        if (statusResult && statusResult.clashReachableViaFallback) {
          // 回退找到 Clash，弹"已通过 xxx 端口替代" + 附带"修正"按钮
          const fallbackPort = statusResult.fallbackApiUrl?.match(/:(\d+)/)?.[1] || '?';
          const msg = I18N.t('settings_clash_port_mismatch')
            .replace('{actual}', fallbackPort);
          showToast(msg, 'warn', {
            duration: 8000,
            action: {
              label: I18N.t('settings_fix_port').replace('{port}', fallbackPort),
              callback: async () => {
                // 通过 getSettings 读取当前设置（保证数据迁移已执行）
                const settings = await sendToBackground({ action: 'getSettings' });
                settings.clashApiUrl = statusResult.fallbackApiUrl;
                await sendToBackground({ action: 'saveSettings', settings });
                // 同步更新输入框
                const apiInput = document.getElementById('settings-api-url');
                if (apiInput) apiInput.value = statusResult.fallbackApiUrl;
                showToast(I18N.t('settings_fixed_port').replace('{port}', fallbackPort), 'success', { duration: 3000 });
                // 重新检测状态指示器
                renderClashApiStatus();
              }
            }
          });
        } else {
          showToast(I18N.t('settings_clash_unreachable'), 'warn', { duration: 4000 });
        }
      }

      // ★ 保存设置后刷新所有状态指示器（使用 latestStatus，避免重复调用 getStatus）
      // DOMContentLoaded 中的并行渲染只在弹窗打开时执行一次，保存设置后必须显式刷新：
      //   1. 刷新设置页 Clash API 状态指示器（绿色"已连接" / 橙色端口不匹配 / 红色无法连接）
      //   2. 调用 initPopup 刷新域名检测、规则列表等
      //   3. 最后调用 refreshPopupStatus 刷新模式按钮 + Clash 状态 + 客户端类型驱动的 UI 降级
      // ★ 顺序关键：refreshPopupStatus 必须在 initPopup 之后调用
      //   原因：initPopup 中的 populateProxyGroupSelects 等异步操作会操作 quick-add / batch-detect
      //         模块内的 select 元素，如果 refreshPopupStatus 在 initPopup 之前调用，
      //         setModuleDisabled 设置的 disabled 属性可能被 initPopup 的后续操作影响。
      //         将 refreshPopupStatus 放到最后，确保 setModuleDisabled 的效果不被覆盖。
      await renderClashApiStatus(latestStatus);
      await initPopup(window._currentTabLayout, Promise.resolve({ settings: await sendToBackground({ action: 'getSettings' }) }));
      refreshPopupStatus(latestStatus);
      } catch (e) {
        // v1.4.9：保存失败如实提示（原实现无 catch，失败时用户看不到任何反馈且按钮永久锁定）
        console.warn('ClashOmega: save settings failed:', e && e.message);
        showToast(I18N.t('settings_save_fail'), 'error');
      } finally {
        // v1.4.9：无论成败都解锁按钮并恢复文案
        saveBtn.disabled = false;
        saveBtn.textContent = _saveOriginalText;
      }
    });
  });

  // 自动检测配置文件路径
  document.getElementById('settings-detect-config')?.addEventListener('click', async () => {
    const btn = document.getElementById('settings-detect-config');
    if (!btn) return;
    btn.disabled = true;
    btn.textContent = '...';
    // v1.4.9：try/finally 保证异常时按钮也能恢复（原实现异常时永久停在"..."）
    try {
      const result = await sendToBackground({ action: 'ping' });
      if (result && result.success && result.configPath && result.configPath !== '(not found)') {
        document.getElementById('settings-config-path').value = result.configPath;
        showToast(result.configPath, 'success');
      } else if (result && !result.success) {
        // Native Host 不可用：明确提示未安装，而非笼统的"未找到配置文件"
        const err = result.error || '';
        if (err.includes('not found') || err.includes('native messaging host') || err.includes('Specified native messaging')) {
          showToast(I18N.t('native_host_not_installed'), 'error', { duration: 5000 });
        } else {
          showToast(I18N.t('settings_detect_fail'), 'error');
        }
      } else {
        showToast(I18N.t('settings_detect_fail'), 'error');
      }
    } catch (e) {
      console.warn('ClashOmega: detect config failed:', e && e.message);
      showToast(I18N.t('settings_detect_fail'), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = I18N.t('settings_detect');
    }
  });

  // 语言切换
  document.getElementById('language-select')?.addEventListener('change', async (e) => {
    await I18N.setLanguage(e.target.value);
    refreshAllI18n();
    // 重新渲染标签页布局编辑器（模块名称需要更新）
    const layout = await getTabLayout();
    renderTabLayoutEditor(layout);
    bindTabLayoutEditorEvents(layout);
    await initPopup();
  });

  // 主题切换（实时预览）
  document.getElementById('theme-select')?.addEventListener('change', async (e) => {
    const theme = e.target.value;
    applyTheme(theme);
    const { settings } = await chrome.storage.local.get('settings');
    settings.theme = theme;
    await chrome.storage.local.set({ settings });
    showToast(I18N.t('settings_save'), 'success');
  });

  // 规则展示模式切换（实时预览）
  document.getElementById('rule-display-mode')?.addEventListener('change', async (e) => {
    const mode = e.target.value;
    const { settings } = await chrome.storage.local.get('settings');
    settings.ruleDisplayMode = mode;
    await chrome.storage.local.set({ settings });
    if (window._scriptRulesWithSource) {
      renderScriptRules(window._scriptRulesWithSource, scriptRulePaginationState.proxies);
    }
  });

  // 分页阈值变更（实时预览）
  document.getElementById('rule-page-size')?.addEventListener('change', async (e) => {
    const threshold = Math.max(10, Math.min(3000, parseInt(e.target.value) || 50));
    e.target.value = threshold;
    const { settings } = await chrome.storage.local.get('settings');
    settings.rulePageSize = threshold;
    await chrome.storage.local.set({ settings });
    if (window._scriptRulesWithSource) {
      renderScriptRules(window._scriptRulesWithSource, scriptRulePaginationState.proxies);
    }
  });

  // 控制台面板 radio 切换：仅当 custom 选中时启用自定义 URL 输入框
  document.querySelectorAll('input[name="dashboard-type"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const customUrlInput = document.getElementById('settings-dashboard-custom-url');
      if (customUrlInput) {
        customUrlInput.disabled = (radio.value === 'custom' && radio.checked) ? false : true;
        // 切换到 custom 时聚焦输入框，提升输入体验
        if (radio.value === 'custom' && radio.checked) {
          customUrlInput.focus();
        }
      }
    });
  });
}

/**
 * 加载设置到表单
 */
async function loadSettingsForm(cachedStatus) {
  const settings = await sendToBackground({ action: 'getSettings' });
  document.getElementById('settings-api-url').value = settings.clashApiUrl || 'http://127.0.0.1:9090';
  document.getElementById('settings-secret').value = settings.clashSecret || '';
  document.getElementById('settings-api-host').value = settings.clashApiHost || '127.0.0.1';
  document.getElementById('settings-api-port').value = settings.clashApiPort || 9090;
  document.getElementById('settings-config-path').value = settings.clashConfigPath || '';
// v1.4.9：赋值目标不可用可选链（JS 语法限制），改判空守卫
const yamlToggleEl = document.getElementById('settings-write-to-yaml');
if (yamlToggleEl) yamlToggleEl.checked = settings.writeToYaml === true;
const fallbackToggleEl = document.getElementById('settings-disable-fallback');
if (fallbackToggleEl) fallbackToggleEl.checked = settings.disableFallback === true;
const remoteToggleEl = document.getElementById('settings-clash-remote-enabled');
if (remoteToggleEl) remoteToggleEl.checked = settings.clashRemoteEnabled === true;

  // 控制台面板选择：选中对应的 radio，custom 时启用自定义 URL 输入框
  const dashboardType = settings.dashboardType || 'metacubexd';
  const customUrlInput = document.getElementById('settings-dashboard-custom-url');
  const dashboardRadio = document.querySelector(`input[name="dashboard-type"][value="${dashboardType}"]`);
  if (dashboardRadio) {
    dashboardRadio.checked = true;
  } else {
    // 类型名异常时回退到 metacubexd
    document.getElementById('dashboard-metacubexd').checked = true;
  }
  if (customUrlInput) {
    customUrlInput.value = settings.dashboardCustomUrl || '';
    // 仅当 custom 选中时启用输入框
    customUrlInput.disabled = (dashboardType !== 'custom');
  }

  // 用户需求：配置路径为空时自动检测并填充到文本框
  // 用户主动填入后 clashConfigPath 非空，不再自动覆盖
  if (!settings.clashConfigPath) {
    autoDetectConfigPath();
  }
  // 主题选择器
  const themeSelect = document.getElementById('theme-select');
  if (themeSelect) {
    themeSelect.value = settings.theme || 'auto';
  }
  // 规则展示模式
  const ruleDisplaySelect = document.getElementById('rule-display-mode');
  if (ruleDisplaySelect) {
    ruleDisplaySelect.value = settings.ruleDisplayMode || 'auto';
  }
  // 分页阈值（下拉选择，兼容旧版保存的非标准值）
  const rulePageSizeInput = document.getElementById('rule-page-size');
  if (rulePageSizeInput) {
    const savedPageSize = settings.rulePageSize || 20;
    const option = rulePageSizeInput.querySelector(`option[value="${savedPageSize}"]`);
    rulePageSizeInput.value = option ? String(savedPageSize) : '20';
  }
  // 缩放比例
  const zoomScale = settings.zoomScale || 100;
  applyZoom(zoomScale);

  // 用户需求：每次打开设置时检测 Native Host 和 Clash API 是否工作正常
  renderNativeHostStatus();
  // 传入 cachedStatus 复用 initPopup 的 getStatus 结果，避免重复请求
  renderClashApiStatus(cachedStatus);
}

/**
 * 自动检测配置文件路径并填充到文本框
 * 仅在用户未手动填写过路径时调用（clashConfigPath 为空）
 * 检测成功后自动填充文本框，但不自动保存到 storage（需用户点"保存设置"）
 */
async function autoDetectConfigPath() {
  const configPathInput = document.getElementById('settings-config-path');
  if (!configPathInput) return;
  // 如果用户已手动输入内容，不覆盖
  if (configPathInput.value.trim()) return;

  const result = await sendToBackground({ action: 'ping' });
  if (result && result.success && result.configPath && result.configPath !== '(not found)') {
    configPathInput.value = result.configPath;
  }
}

/**
 * 检测并渲染 Native Host 状态（设置页连接配置子标签页顶部）
 * 每次打开设置页时自动调用，检测 Native Host 是否安装并正常工作
 */
async function renderNativeHostStatus() {
  const statusEl = document.getElementById('native-host-status');
  if (!statusEl) return;

  // 显示检测中状态
  statusEl.className = 'native-host-status native-host-status--checking';
  statusEl.innerHTML = '';
  statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
  statusEl.appendChild(el('span', { className: 'native-host-status-text' }, I18N.t('native_host_checking')));

  // 调用 background 检测 Native Host
  const result = await sendToBackground({ action: 'ping' });

  statusEl.innerHTML = '';
  if (result && result.success) {
    // Native Host 可用
    statusEl.className = 'native-host-status native-host-status--ok';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    const textEl = el('span', { className: 'native-host-status-text' }, I18N.t('native_host_installed'));
    if (result.configPath && result.configPath !== '(not found)') {
      textEl.title = result.configPath;
    }
    statusEl.appendChild(textEl);
  } else {
    // v1.4.11：按失败原因给出不同文案与指引
    // 原来所有失败都显示「未安装，请运行 install.ps1」——宿主启动失败 / 扩展 ID 不匹配
    // / 通信超时 都会被误导成「未安装」，用户反复重装却始终无效。
    const reason = result?.reason || 'unknown';
    const textKey = {
      not_installed: 'native_host_not_installed',
      id_mismatch:   'native_host_id_mismatch',
      start_failed:  'native_host_start_failed',
      exited:        'native_host_exited',
      timeout:       'native_host_timeout',
      cooldown:      'native_host_cooldown_hint',
      unknown:       'native_host_not_installed'
    }[reason] || 'native_host_not_installed';
    const hintKey = {
      not_installed: 'native_host_not_installed_hint',
      id_mismatch:   'native_host_id_mismatch_hint',
      start_failed:  'native_host_start_failed_hint',
      exited:        'native_host_exited_hint',
      timeout:       'native_host_timeout_hint',
      cooldown:      'native_host_cooldown_hint',
      unknown:       'native_host_not_installed_hint'
    }[reason] || 'native_host_not_installed_hint';
    statusEl.className = 'native-host-status native-host-status--error';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    statusEl.appendChild(el('span', { className: 'native-host-status-text' }, I18N.t(textKey)));
    // 添加排查指引
    const hintEl = el('div', { className: 'native-host-status-hint' });
    hintEl.appendChild(el('span', {}, I18N.t(hintKey)));
    // 仍保留安装脚本入口（所有原因都需要时可用）
    const linkEl = el('a', { className: 'native-host-install-link', title: I18N.t('native_host_install_link_title') }, I18N.t('native_host_install_link'));
    linkEl.href = '#';
    linkEl.addEventListener('click', (e) => {
      e.preventDefault();
      showToast(I18N.t('native_host_install_toast'), 'warn', { duration: 6000 });
    });
    hintEl.appendChild(linkEl);
    statusEl.appendChild(hintEl);
  }
}

/**
 * 检测并渲染 Clash API 连接状态（设置页连接配置子标签页，Native Host 下方）
 * 与 Native Host 检测完全独立，每次打开设置页时自动调用
 *
 * 三种状态：
 *   - 绿色（--ok）：用户配置的 URL 可达
 *   - 橙色（--warn）：用户配置的 URL 不通，但回退探测找到了 Clash（附带「更正」「忽略」按钮）
 *   - 红色（--error）：Clash API 完全不可达
 *
 * 忽略逻辑：用户点击「忽略」后，通过 chrome.storage.session 记录忽略标志，
 *   到下次保存设置前不再显示橙色警告（仍显示绿色「已连接」状态）。
 */
// v1.4.9：上一次渲染的状态签名。5s 轮询每轮都会调用本函数重绘整个状态卡，
// 原实现无条件 innerHTML='' 重建 → 用户正要点击「更正端口 / 忽略」按钮时按钮被换成
// 新 DOM 实例，点击落空。状态签名未变化时跳过重建，保留原 DOM（按钮可正常点击）。
let _lastApiStatusSignature = null;

async function renderClashApiStatus(cachedStatus) {
  const statusEl = document.getElementById('clash-api-status');
  if (!statusEl) return;

  // 显示检测中状态（仅在签名变化时才重建；轮询路径签名不变时直接跳过）
  const checkingSig = '__checking__';
  if (_lastApiStatusSignature !== checkingSig) {
    _lastApiStatusSignature = checkingSig;
    statusEl.className = 'native-host-status native-host-status--checking';
    statusEl.innerHTML = '';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    statusEl.appendChild(el('span', { className: 'native-host-status-text' }, I18N.t('clash_api_checking')));
  }

  // 如果传入了缓存的状态结果则复用，避免重复调用 getStatus（弹窗打开时 initPopup 已调用过一次）
  const result = cachedStatus || await sendToBackground({ action: 'getStatus' });

  // 用 clashConfiguredUrlReachable 判断用户配置的 URL 是否通（不走回退）
  // 这样设置页状态指示器准确反映"用户配置是否正确"，而非"Clash 是否可用"
  const okSig = 'ok:' + (result && result.clashConfiguredUrlReachable ? '1' : '0');
  if (result && result.clashConfiguredUrlReachable) {
    if (_lastApiStatusSignature === okSig && statusEl.querySelector('.native-host-status--ok')) return;
    _lastApiStatusSignature = okSig;
    statusEl.innerHTML = '';
    statusEl.className = 'native-host-status native-host-status--ok';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    const textEl = el('span', { className: 'native-host-status-text' }, I18N.t('settings_clash_connected'));
    if (result.config) {
      const port = result.proxyPort;
      textEl.title = `${result.clashApiHost}:${port}`;
    }
    statusEl.appendChild(textEl);
  } else if (result && result.clashReachableViaFallback) {
    // 用户配置的 URL 不通，但回退探测找到了 Clash

    // 检查用户是否已点击「忽略」本次端口不匹配警告
    // 忽略标志存储在 chrome.storage.session，浏览器关闭后自动清除
    // 保存设置时会清除忽略标志，确保下次配置变更后重新检测
    const { clashApiMismatchIgnored } = await safeSessionGet('clashApiMismatchIgnored');
    const fallbackPort = result.fallbackApiUrl?.match(/:(\d+)/)?.[1] || '?';
    const fallbackSig = clashApiMismatchIgnored
      ? 'fallback-ignored:' + fallbackPort
      : 'fallback-warn:' + fallbackPort;
    if (clashApiMismatchIgnored) {
      // 用户已忽略：显示绿色「已连接」状态，不显示橙色警告和按钮
      if (_lastApiStatusSignature === fallbackSig && statusEl.querySelector('.native-host-status--ok')) return;
      _lastApiStatusSignature = fallbackSig;
      statusEl.innerHTML = '';
      statusEl.className = 'native-host-status native-host-status--ok';
      statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
      statusEl.appendChild(el('span', { className: 'native-host-status-text' }, I18N.t('settings_clash_connected')));
      return;
    }

    // 显示橙色警告状态
    // v1.4.9：签名未变时跳过重建，保留「更正 / 忽略」按钮的 DOM 实例，
    // 避免 5s 轮询把用户正要点击的按钮换成新元素导致点击落空
    if (_lastApiStatusSignature === fallbackSig && statusEl.querySelector('.clash-api-actions')) return;
    _lastApiStatusSignature = fallbackSig;
    statusEl.innerHTML = '';
    statusEl.className = 'native-host-status native-host-status--warn';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    const msg = I18N.t('settings_clash_port_mismatch')
      .replace('{actual}', fallbackPort);
    statusEl.appendChild(el('span', { className: 'native-host-status-text' }, msg));

    // 按钮容器：更正 + 忽略
    const actionsEl = el('span', { className: 'clash-api-actions' });

    // 「更正为 XXX 端口」按钮
    if (result.fallbackApiUrl) {
      const fixBtn = el('button', {
        type: 'button',
        className: 'clash-api-fix-btn'
      }, I18N.t('settings_fix_port').replace('{port}', fallbackPort));
      fixBtn.onclick = async () => {
        fixBtn.disabled = true;
        const originalText = fixBtn.textContent;
        fixBtn.textContent = '...';
        try {
          // 通过 getSettings 读取当前设置（保证数据迁移已执行）
          const settings = await sendToBackground({ action: 'getSettings' });
          settings.clashApiUrl = result.fallbackApiUrl;
          await sendToBackground({ action: 'saveSettings', settings });
          // 更正后清除忽略标志（配置已变更，警告已解决）
          await safeSessionRemove('clashApiMismatchIgnored');
          showToast(I18N.t('settings_fixed_port').replace('{port}', fallbackPort), 'success', { duration: 3000 });
          // 重新检测状态
          await renderClashApiStatus();
          // 同步更新输入框的值
          const apiInput = document.getElementById('settings-api-url');
          if (apiInput) apiInput.value = result.fallbackApiUrl;
        } catch (e) {
          showToast(I18N.t('settings_save_fail'), 'error');
        } finally {
          fixBtn.disabled = false;
          fixBtn.textContent = originalText;
        }
      };
      actionsEl.appendChild(fixBtn);
    }

    // 「忽略」按钮：本次会话内不再提示端口不匹配警告
    const ignoreBtn = el('button', {
      type: 'button',
      className: 'clash-api-ignore-btn'
    }, I18N.t('settings_ignore_mismatch'));
    ignoreBtn.onclick = async () => {
      ignoreBtn.disabled = true;
      try {
        // 记录忽略标志到 session 存储（浏览器关闭后自动清除）
        // 保存设置时会清除忽略标志，确保下次配置变更后重新检测
        await safeSessionSet({ clashApiMismatchIgnored: true });
        // 重新渲染为绿色「已连接」状态
        await renderClashApiStatus();
      } catch (e) {
        ignoreBtn.disabled = false;
      }
    };
    actionsEl.appendChild(ignoreBtn);

    statusEl.appendChild(actionsEl);
  } else {
    statusEl.className = 'native-host-status native-host-status--error';
    statusEl.appendChild(el('span', { className: 'native-host-status-dot' }));
    statusEl.appendChild(el('span', { className: 'native-host-status-text' }, I18N.t('settings_clash_unreachable')));
  }
}

// ──── 初始化（渐进式渲染） ────

/**
 * 刷新弹窗所有状态指示器（模式切换按钮高亮、Clash 状态、系统代理状态、clash 按钮 disabled、Clash API 状态指示器）
 *
 * 使用场景：保存设置后、模式切换后等需要同步刷新状态显示的场合。
 * DOMContentLoaded 中的并行渲染只在弹窗打开时执行一次，后续状态变更必须显式调用本函数刷新。
 *
 * @param {object} freshStatus - 已获取的最新 getStatus 结果（避免重复请求）
 */
function refreshPopupStatus(freshStatus) {
  if (!freshStatus) return;
  // 模式切换按钮高亮（系统代理/直连/clash代理）
  renderModeSwitch(freshStatus.mode);
  // 主页 Clash 状态点 + 状态文本（使用当前缓存的 layout，避免重复 getTabLayout）
  renderClashStatus(freshStatus.clashRunning, freshStatus.config, freshStatus.proxyPort, window._currentTabLayout);
  // ★ 方案 I1：sysProxy 已不在 getStatus 返回中，改为异步加载（5 秒轮询时刷新）
  // 异步加载会立即显示"加载中..."，500-1000ms 后更新为真实状态
  loadSystemProxyStatus();
  // ★ 方案 J1：clientType 已不在 getStatus 返回中（clientType=null），改为异步加载
  // 5 秒轮询时异步触发 loadClientType，客户端类型变化时才重新渲染 UI 降级
  loadClientType();
  // clash 按钮 disabled 状态：Clash 不可用时禁用，避免点击后失败
  const clashBtn = document.querySelector('#mode-switch button[data-mode="clash"]');
  if (clashBtn) clashBtn.disabled = !freshStatus.clashRunning;
}

/**
 * 禁用/启用模块内的所有交互元素（input/button/select）
 * 用于非 CVR 客户端的 UI 降级：不支持文件操作的模块被禁用
 * @param {string} moduleId - 模块 DOM ID
 * @param {boolean} disabled - true=禁用，false=启用
 * @param {string[]} excludeIds - 排除的元素 ID 列表（这些元素不受影响）
 */
function setModuleDisabled(moduleId, disabled, excludeIds = []) {
  const module = document.getElementById(moduleId);
  if (!module) return;
  module.querySelectorAll('input, button, select').forEach(el => {
    if (excludeIds.includes(el.id)) return;
    // C3 修复（v1.4.6）：改用 setElementDisabled 统一防抖锁检查
    // 场景：5s 轮询触发 updateClientTypeUI → setModuleDisabled，强制覆盖防抖锁状态
    // 导致 addRule 防抖期间 addBtn.disabled 被覆盖为 false，并发 addRule 可损坏 Script.js
    // 防抖锁由 bindQuickAddRuleEvents 设置 dataset.lockedByDebounce='1'，finally 中清除
    setElementDisabled(el, disabled);
  });
  // 视觉提示：添加/移除禁用样式类 + 设置禁用原因（CSS ::after 通过 attr 显示）
  if (disabled) {
    module.classList.add('module-file-ops-disabled');
    const reason = (typeof I18N !== 'undefined' && I18N.t)
      ? I18N.t('module_disabled_file_ops')
      : 'File operations not supported'; // 防御分支（I18N 未加载时），不预设语言
    module.setAttribute('data-disabled-reason', reason);
  } else {
    module.classList.remove('module-file-ops-disabled');
    module.removeAttribute('data-disabled-reason');
  }
}

/**
 * 根据客户端类型更新 UI 显示
 * - Clash Verge Rev：显示完整的 Script.js 规则管理 UI，启用所有依赖文件操作的模块
 * - 其他客户端（FLClash / CFW / mihomo / unknown）：隐藏规则列表，显示"不支持"提示，
 *   禁用快捷添加、批量添加等依赖文件操作的模块
 *
 * 当客户端类型变化时（如从 CVR 切到 FLClash），自动清空旧规则并重新加载，
 * 避免显示上一个客户端的残留规则内容
 *
 * @param {string} clientType - detectClashClient 返回的客户端类型
 * @param {boolean} fileOperationSupported - 是否支持文件级操作
 */
function updateClientTypeUI(clientType, fileOperationSupported) {
  const unsupportedBox = document.getElementById('script-rule-unsupported');
  const contentWrapper = document.getElementById('script-rule-content');
  const clientNameEl = document.getElementById('unsupported-client-name');

  // 检测客户端类型是否变化
  const lastClientType = window._lastDisplayedClientType;
  const clientChanged = lastClientType !== undefined && lastClientType !== clientType;
  window._lastDisplayedClientType = clientType;

  const fileOpSupported = fileOperationSupported === true;

  // 诊断日志：帮助排查客户端类型检测和模块禁用状态问题
  console.log(`ClashOmega: updateClientTypeUI(clientType=${clientType}, fileOpSupported=${fileOpSupported}, clientChanged=${clientChanged})`);

  // 根据文件操作支持状态启用/禁用依赖文件操作的模块
  // 非 CVR 客户端不支持文件级规则写入（addClashRule / batchAddClashRules 会返回 file_op_not_supported）
  // - 快捷添加规则（quick-add）：整个模块禁用
  // - 批量检测（batch-detect）：保留"检测页面域名"按钮，禁用批量添加相关元素
  setModuleDisabled('module-quick-add', !fileOpSupported);
  setModuleDisabled('module-batch-detect', !fileOpSupported, ['batch-detect-btn']);

  if (fileOpSupported) {
    // Clash Verge Rev：隐藏提示，显示完整规则 UI
    if (unsupportedBox) unsupportedBox.style.display = 'none';
    if (contentWrapper) contentWrapper.style.display = '';
    // 客户端切换到 CVR 时，重新加载规则（可能之前显示的是 FLClash 的空列表）
    if (clientChanged) {
      console.log(`ClashOmega: client type changed to ${clientType}, reloading rules`);
      loadScriptRules().catch(e => console.warn('reload rules failed:', e));
    }
    return;
  }

  // 非 CVR 客户端：显示"不支持"提示，隐藏规则列表
  if (unsupportedBox) unsupportedBox.style.display = 'block';
  if (contentWrapper) contentWrapper.style.display = 'none';

  // 显示检测到的客户端名称
  const clientNames = {
    'flclash': 'FLClash',
    'clash-for-windows': 'Clash for Windows',
    'clash-nyanpasu': 'Clash Nyanpasu',
    'clash-meta': 'mihomo / Clash.Meta',
    'unknown': I18N.t ? I18N.t('client_unknown') : '未识别'
  };
  if (clientNameEl) {
    const name = clientNames[clientType] || clientType;
    clientNameEl.textContent = `${I18N.t ? I18N.t('client_current') : '当前客户端'}：${name}`;
  }

  // 客户端切换到非 CVR 时，清空旧的 Script.js 规则列表（避免残留 CVR 规则）
  // 内置 Clash 规则（GET /rules）会由 loadScriptRules 中的 getClashRules 自动刷新
  if (clientChanged) {
    console.log(`ClashOmega: client type changed to ${clientType}, clearing script rules`);
    window._scriptRulesWithSource = [];
    renderScriptRules([], null);
    // 重新加载内置 Clash 规则（走 API，非 CVR 也可用）
    loadScriptRules().catch(e => console.warn('reload clash rules failed:', e));
  }
}

/**
 * 初始化弹窗 UI（域名检测、规则列表、事件绑定）
 *
 * 优化说明：layout 和 settingsPromise 由外部 DOMContentLoaded 并行发起后传入，
 * 避免本函数内部重复 getTabLayout() 和 chrome.storage.local.get('settings')。
 * Clash/系统代理状态渲染已在 DOMContentLoaded 中通过 .then() 处理，此处不重复。
 *
 * 向后兼容：支持无参数调用（保存设置/模式切换后刷新场景），此时内部默认获取 layout 和 settings。
 * 注意：无参数调用时不会刷新 Clash 状态/系统代理状态，需调用方显式调用 refreshPopupStatus。
 *
 * @param {object} [layout] - 已获取的标签页布局（可选，未传入时内部 getTabLayout）
 * @param {Promise} [settingsPromise] - 已发起的 settings 读取 Promise（可选，未传入时内部发起）
 */
async function initPopup(layout, settingsPromise) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) {
    document.getElementById('current-domain').textContent = 'N/A';
    return;
  }

  let domain;
  try {
    domain = new URL(tab.url).hostname;
  } catch {
    document.getElementById('current-domain').textContent = I18N.t('domain_check_not_matched');
    return;
  }

  // 向后兼容：无参数调用时内部获取 layout 和 settings（保存设置/模式切换后的刷新场景）
  const effectiveLayout = layout || window._currentTabLayout || await getTabLayout();
  const effectiveSettingsPromise = settingsPromise || chrome.storage.local.get('settings');

  window._currentTabLayout = effectiveLayout;

  // settings 通过外部并行发起，这里 await 复用（用于域名检测模式判断）
  // 此时 settings 大概率已到达（本地读取比网络快），await 几乎无等待
  const { settings } = await effectiveSettingsPromise;

  // Clash 远程管理：刷新模块显示状态和按钮选中状态
  // 场景：保存设置后 / 重启 Clash 后调用 initPopup，需重新读取 settings 并更新 UI
  // （DOMContentLoaded 的 settingsPromise.then 只在 popup 首次打开时执行一次，不会自动刷新）
  setClashRemoteModuleVisible(settings?.clashRemoteEnabled === true);
  renderClashRemoteMode(settings?.clashRemoteMode || 'rule');

  // 注意：Clash 状态和系统代理状态的渲染已在 DOMContentLoaded 中通过 .then() 处理，
  // 这里不再重复，避免双重渲染。
  // 但保存设置/模式切换后需要显式刷新状态，请调用方使用 refreshPopupStatus(freshStatus)。

  populateProxyGroupSelects();

  const scriptRulesPromise = loadScriptRules();

  const currentMode = settings?.currentMode || 'system';
  const domainCheckModeHint = document.getElementById('domain-check-mode-hint');
  const domainCheckMatched = document.getElementById('domain-check-matched');
  const domainCheckNotMatched = document.getElementById('domain-check-not-matched');

  if (currentMode !== 'clash') {
    domainCheckModeHint.style.display = 'block';
    domainCheckMatched.innerHTML = '';
    domainCheckNotMatched.style.display = 'none';
    // Minor 2 修复（v1.4.6）：loadScriptRules 可能返回 null（序号过期），调用方需 null 检查
    // 原实现 .then(({ clashRules, proxies }) => {...}) 解构 null 会抛 TypeError
    scriptRulesPromise.then(result => {
      if (!result) return;
      const { clashRules, proxies } = result;
      if (clashRules) {
        renderRuleList(clashRules, proxies);
      }
    });
  } else {
    domainCheckModeHint.style.display = 'none';
    // Minor 2 修复（v1.4.6）：同上，null 检查
    scriptRulesPromise.then(result => {
      if (!result) return;
      const { clashRules, proxies } = result;
      if (!clashRules) return;

      const matched = findMatchingRules(domain, clashRules);
      renderRuleList(clashRules, proxies);

      const localImprecise = matched.length === 0 || matched.every(r => normalizeRuleType(r.type) === 'MATCH');

      if (localImprecise) {
        document.getElementById('current-domain').textContent = domain;
        const matchedEl = document.getElementById('domain-check-matched');
        const notMatchedEl = document.getElementById('domain-check-not-matched');
        notMatchedEl.style.display = 'none';
        matchedEl.innerHTML = '';
        const detecting = el('div', { style: 'color: var(--md-sys-color-on-surface-variant); font: var(--md-typescale-body-small); padding: var(--md-spacing-1) 0;' }, I18N.t('domain_check_detecting'));
        matchedEl.appendChild(detecting);
      } else {
        renderDomainRuleCheck(domain, matched, proxies);
      }

      // v1.4.9：检测轮次令牌。用户快速切换域名 / 重复触发检测时，旧一轮的
      // setTimeout 重试仍会在 800ms 后触发并用旧数据覆盖新渲染（定时器从不取消）。
      // 每轮检测递增全局 epoch，回调渲染前校验令牌，过期轮次的渲染直接放弃。
      const checkEpoch = (window._domainCheckEpoch = (window._domainCheckEpoch || 0) + 1);
      const queryConnections = (retryCount = 0) => {
        // ★ 性能优化：重试间隔 1500ms → 800ms，最多重试 2 次（总时长 1.6s，原 1.5s 1 次）
        // 原因：首次查询未命中通常是 Clash 内核还在建立连接，800ms 间隔多次重试比 1500ms 单次重试命中率更高
        // 风险评估：800ms 间隔可能仍查不到（连接建立需 1s+），但总时长不变，用户体验不恶化
        sendToBackground({ action: 'getDomainConnections' }).then(connResult => {
          if (checkEpoch !== window._domainCheckEpoch) return; // 已有更新的检测轮次，丢弃陈旧结果
          if (connResult.success && connResult.connections) {
            const connMatched = findMatchingRulesFromConnections(domain, connResult.connections, clashRules);
            if (connMatched.length > 0) {
              renderDomainRuleCheck(domain, connMatched, proxies);
            } else if (localImprecise && retryCount < 2) {
              setTimeout(() => { if (checkEpoch === window._domainCheckEpoch) queryConnections(retryCount + 1); }, 800);
            } else {
              renderDomainRuleCheck(domain, matched, proxies);
            }
          } else if (localImprecise && retryCount < 2) {
            setTimeout(() => { if (checkEpoch === window._domainCheckEpoch) queryConnections(retryCount + 1); }, 800);
          } else {
            renderDomainRuleCheck(domain, matched, proxies);
          }
        });
      };
      queryConnections();
    });
  }

  // 绑定事件（同步，不依赖异步数据）
  if (!window._popupEventsBound) {
    bindQuickAddRule(domain);
    bindDomainDetection(tab.id);
    bindScriptInitButton();
    window._popupEventsBound = true;
  }
}

// ──── 版本更新检测 ────

/**
 * 检测 GitHub 是否有新版本，并在设置页"关于 ClashOmega"旁显示版本号与更新提示
 *
 * 策略：
 * 1. 从 chrome.runtime.getManifest() 读取当前版本（无网络请求）
 * 2. 立即显示当前版本号
 * 3. 异步请求 GitHub Releases API（24 小时缓存，避免每次打开 popup 都请求）
 * 4. 比较语义化版本号，有更新则显示提示链接
 *
 * 容错：网络失败/API 限速/JSON 解析失败时静默降级为"仅显示当前版本"，不阻塞主流程
 */
async function checkVersionUpdate() {
  const versionEl = document.getElementById('about-version');
  const updateHintEl = document.getElementById('about-update-hint');
  if (!versionEl || !updateHintEl) return;

  // 读取当前版本（manifest.json 的 version 字段，无 v 前缀）
  const currentVersion = chrome.runtime.getManifest().version;
  const currentTag = `v${currentVersion}`;

  // 立即显示当前版本号（loading 状态保留，等待 GitHub 比较结果决定颜色）
  versionEl.textContent = currentTag;
  versionEl.classList.remove('version-info--loading');

  // GitHub API：获取最新 release 的 tag_name
  // 限速：未授权 60 次/小时/IP，单用户绰绰有余；24 小时缓存进一步降低请求频率
  const CACHE_KEY = '_versionCheckCache';
  const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 小时（毫秒）

  try {
    // 1. 先读缓存
    const { [CACHE_KEY]: cache } = await chrome.storage.local.get(CACHE_KEY);
    const now = Date.now();
    let latestTag = null;

    if (cache && cache.tag && (now - cache.checkedAt) < CACHE_TTL) {
      // 缓存有效，直接用
      latestTag = cache.tag;
    } else {
      // 缓存过期或不存在，请求 GitHub API
      const apiUrl = 'https://api.github.com/repos/ciskonc/ClashOmega/releases/latest';
      const response = await fetch(apiUrl, {
        headers: { 'Accept': 'application/vnd.github+json' },
        cache: 'no-store'
      });
      if (!response.ok) {
        // 限速或网络错误：静默降级，不显示更新提示
        // 但如果有旧缓存（已过期），仍尝试用旧缓存比较（避免限速期间丢失提示）
        if (cache && cache.tag) {
          latestTag = cache.tag;
        } else {
          return;
        }
      } else {
        const data = await response.json();
        latestTag = data?.tag_name || null;
        if (latestTag) {
          // 写入缓存（即使本次失败也保留旧值，下次打开 popup 再重试）
          await chrome.storage.local.set({
            [CACHE_KEY]: { tag: latestTag, checkedAt: now }
          });
        }
      }
    }

    if (!latestTag) return;

    // 比较语义化版本号：剥离 v 前缀，按 . 分割，数字比较
    const hasUpdate = compareSemver(latestTag, currentTag) > 0;

    if (hasUpdate) {
      // 显示更新提示（链接到 releases/latest，浏览器自动跳转最新版本）
      updateHintEl.textContent = I18N.t('version_update_available') + ' ' + latestTag;
      updateHintEl.style.display = 'inline-flex';
      // 版本号用 error 色，引起注意
      versionEl.classList.add('version-info--latest');
      versionEl.style.color = 'var(--md-sys-color-error)';
    } else {
      // 已是最新版本
      versionEl.classList.add('version-info--latest');
      versionEl.title = I18N.t('version_latest');
    }
  } catch (e) {
    // 任何异常：静默失败，保留已显示的当前版本号
    console.warn('Version check failed:', e.message);
  }
}

/**
 * 语义化版本号比较
 * @param {string} a - 形如 "v1.3.7" 或 "1.3.7"
 * @param {string} b - 形如 "v1.3.7" 或 "1.3.7"
 * @returns {number} a > b → 1, a < b → -1, a === b → 0
 */
function compareSemver(a, b) {
  const parse = (v) => v.replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const [aMajor, aMinor, aPatch] = parse(a);
  const [bMajor, bMinor, bPatch] = parse(b);
  if (aMajor !== bMajor) return aMajor - bMajor;
  if (aMinor !== bMinor) return aMinor - bMinor;
  return aPatch - bPatch;
}

// ──── 入口 ────

document.addEventListener('DOMContentLoaded', async () => {
  // ★ 性能优化：初始化阶段并行化
  // 原串行流程：initTheme → I18N.init → getZoomScale → getTabLayout（4 次 await 串行）
  // 优化后：initTheme 先执行（避免主题闪烁）→ I18N.init + getZoomScale + getTabLayout 并行
  // 风险评估：initTheme 必须先执行（原注释"在 i18n 之前，避免闪烁"），其余 3 个无数据依赖可并行

  // initTheme 先执行（主题切换闪烁风险，必须先应用主题再渲染 i18n 文本）
  await initTheme();

  // 监听系统主题变化（玻璃拟态变体切换）
  bindSystemThemeListener();

  // I18N.init + getZoomScale + getTabLayout 并行（无数据依赖）
  const [, zoomScale, layout] = await Promise.all([
    I18N.init(),
    getZoomScale(),
    getTabLayout()
  ]);

  refreshAllI18n();

  // 应用缩放比例
  applyZoom(zoomScale);

  window._currentTabLayout = layout;
  // 获取标签页布局并构建 UI
  buildTabLayout(layout);

  // 绑定标签页切换
  bindTabEvents();

  // 绑定各功能事件
  bindModeSwitchEvents();
  bindDomainCheckDeleteEvents();
  bindRuleListDeleteEvents();
  bindSettingsEvents();
  bindScriptRulesControls();
  bindSettingsSubTabEvents();
  // M4 修复（v1.4.5）：quick-add-btn 事件绑定只执行一次，由 DOMContentLoaded 调用
  // 原 bindQuickAddRule 每次 initPopup 都 addEventListener，导致重复绑定
  bindQuickAddRuleEvents();
  renderLanguageSetting();
  renderThemeSetting();

  // ★ 性能优化：并行渐进式渲染（先到先渲染）
  //
  // 思路：弹窗打开时「模式切换按钮高亮」和「Clash/系统代理状态」是最先映入眼帘的内容，
  //       前者依赖 settings（chrome.storage.local 本地读取，毫秒级），
  //       后者依赖 getStatus（需要通过 Service Worker 调 Clash API 探测，百毫秒~秒级）。
  //       两者无数据依赖，若串行等待则用户看到的是「空白 → 全部渲染完成」；
  //       改为并行发起 + 各自 .then() 独立渲染后，用户看到的是渐进式出现：
  //         ① settings 先到 → 模式按钮立即高亮（几乎瞬时）
  //         ② getStatus 随后到 → Clash 状态点 + 系统代理状态点亮起
  //       即使 getStatus 慢到 1s，用户也能立即看到当前模式，而非空白。
  //
  //       后续 loadSettingsForm 和 initPopup 复用同一个 Promise，不重复请求。
  const settingsPromise = chrome.storage.local.get('settings');  // 本地，快
  const statusPromise = sendToBackground({ action: 'getStatus' }); // 网络，慢

  // ★ 方案 I1：popup 打开瞬间立即显示 Clash/系统代理 加载中状态（橙色），避免 HTML 初始红色状态点闪烁
  // 等 statusPromise / loadSystemProxyStatus 返回后再渲染真实状态
  renderClashStatus(null, null, null, layout);

  // settings 先到 → 立即渲染模式切换按钮（系统代理/直连/clash代理 高亮）
  settingsPromise.then(({ settings }) => {
    if (settings && settings.currentMode) {
      renderModeSwitch(settings.currentMode);
    }
    // Clash 远程管理：根据启用状态显示/隐藏模块
    if (settings) {
      setClashRemoteModuleVisible(settings.clashRemoteEnabled === true);
      // 渲染 Clash 内核模式按钮选中状态（保留上次切换的模式，或默认 rule）
      renderClashRemoteMode(settings.clashRemoteMode || 'rule');
    }
  });

  // status 先到 → 立即渲染 Clash 连接状态 + 客户端类型驱动的 UI 降级
  // ★ 方案 I1：sysProxy 已不在 getStatus 返回中，改为独立异步加载（与 statusPromise 并行触发）
  // ★ 方案 J1：clientType=null 表示异步加载中，不触发 UI 降级，等 loadClientType 返回后再应用
  statusPromise.then(status => {
    renderClashStatus(status.clashRunning, status.config, status.proxyPort, layout);

    const clashBtn = document.querySelector('#mode-switch button[data-mode="clash"]');
    if (clashBtn) {
      clashBtn.disabled = !status.clashRunning;
    }

    if (!status.clashRunning && !window._clashStatusNotified) {
      window._clashStatusNotified = true;
      showToast(I18N.t('error_clash_not_running'), 'warn', { duration: 4000 });
    }

    // ★ 方案 J1：clientType=null（未知）时不触发 UI 降级，等 loadClientType 异步返回后再应用
    // 原实现：updateClientTypeUI(status.clientType, ...) 立即应用，但 clientType 来自 getStatus 串行 detectClashClient
    // 优化后：getStatus 不再等 detectClashClient，clientType=null；loadClientType 异步调用独立 action
    if (status.clientType !== null && status.clientType !== undefined) {
      updateClientTypeUI(status.clientType, status.fileOperationSupported);
    }
  });

  // ★ 方案 I1：异步加载系统代理状态，与 statusPromise 并行触发
  // 主页加载时立即显示"加载中..."，500-1000ms 后异步更新为真实 Windows 系统代理状态
  loadSystemProxyStatus();

  // ★ 方案 J1：异步加载客户端类型，与 statusPromise + loadSystemProxyStatus 并行触发
  // Clash 状态点立即可见（不依赖 clientType），UI 降级（模块禁用）异步应用
  loadClientType();

  // ★ 性能优化（方案 D）：loadSettingsForm 改非阻塞，initPopup 不再 await statusPromise
  // 原流程：await statusPromise → loadSettingsForm(status) → ... → await initPopup
  // 优化后：statusPromise.then(loadSettingsForm) 非阻塞，initPopup 立即执行
  // 收益：initPopup 不再等 getStatus 返回（getStatus 是最慢的步骤），主页域名检测提前启动
  // 风险：用户在 initPopup 完成前快速切换设置页，可能看到空表单（极端情况，loadSettingsForm 会异步填充）
  statusPromise.then(status => {
    loadSettingsForm(status);
  });

  // 初始化标签页布局编辑器（同步，不依赖 status）
  renderTabLayoutEditor(layout);
  bindTabLayoutEditorEvents(layout);

  // 底部「重启 Clash 内核」按钮
  document.getElementById('restart-clash-btn')?.addEventListener('click', triggerRestartClash);

  // 「控制台」按钮 — 打开 metacubexd 网页控制台
  const dashboardBtn = document.getElementById('web-dashboard-btn');
  if (dashboardBtn) {
    dashboardBtn.addEventListener('click', openWebDashboard);
  }

  // initPopup 复用已发起的 settingsPromise（避免重复 chrome.storage.local.get）
  // layout 也通过参数传入，避免 initPopup 内部重复 getTabLayout()
  // ★ 不再 await statusPromise，initPopup 可提前执行（方案 D 核心改动）
  await initPopup(layout, settingsPromise);

  // 版本更新检测（非阻塞，不影响主流程；网络失败时静默降级为仅显示当前版本号）
  checkVersionUpdate();

  // ── 定期刷新状态（5秒轮询）──
  // 场景：popup 长时间打开时，Clash 客户端那边切换了端口/配置/客户端类型，
  //       或 Clash 崩溃/重启，popup 不感知仍显示旧状态。
  //       定期轮询 getStatus 可覆盖这些场景，客户端类型变化时自动重载规则。
  // 性能：一次 getStatus = 1 次 Clash API GET /configs + 1 次 Native Host ping，
  //       5 秒间隔对 localhost 零负载，popup 关闭后 interval 自动清除（页面卸载）
  // M6 修复（v1.4.5）：增加 Native Host 可用性跳变检测
  // 场景：用户在 Native Host 未安装时打开 popup，点击"查看安装指引"跳转设置页，
  //       完成安装后切回规则页，5s 轮询应检测到 Native Host 可用并触发 loadScriptRules
  // 原实现仅 clientType 变化时刷新，无法检测 Native Host 升级（clientType 不变）
  let _lastNativeHostInstalled = null;
  window._statusRefreshTimer = setInterval(async () => {
    try {
      const freshStatus = await sendToBackground({ action: 'getStatus' });
      if (freshStatus) {
        refreshPopupStatus(freshStatus);
        // 同步刷新设置页 Clash API 状态指示器（用户可能停留在设置页）
        renderClashApiStatus(freshStatus);

        // M6 修复：Native Host 可用性跳变检测
        // 从 false→true 跳变时，用户可能刚安装/升级 Native Host，需刷新规则列表
        const currentNativeHostInstalled = freshStatus.nativeHostInstalled === true;
        if (_lastNativeHostInstalled === false && currentNativeHostInstalled === true) {
          console.log('ClashOmega: Native Host became available, reloading script rules');
          loadScriptRules().catch(e => console.warn('reload rules after native host recovery failed:', e));
        }
        _lastNativeHostInstalled = currentNativeHostInstalled;
      }
    } catch (e) {
      // 静默失败，不打断用户操作
      console.warn('ClashOmega: status refresh failed:', e.message);
    }
  }, 5000);
});
