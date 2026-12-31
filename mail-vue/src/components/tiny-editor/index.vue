<template>
  <div class="editor-box" :class="{ 'editor-box-loading': loadState }">
    <loading class="loading" v-if="loadState === 'loading'"/>
    <div v-else-if="loadState === 'failed'" class="editor-error" role="alert">
      <span>{{ t('operateFailed') }}</span>
      <button type="button" class="el-button el-button--primary" @click="initTinyMCE">{{ t('mailListLoadRetry') }}</button>
    </div>
    <textarea v-else style="outline: none" :id="editorId" ref="editorRef"></textarea>
  </div>
</template>

<script>
// A script can outlive its first editor. Settle it once, even if all drafts closed.
let pendingScript;
function loadScript() {
  if (pendingScript) return pendingScript;
  pendingScript = new Promise((resolve, reject) => {
    const src = '/tinymce/tinymce.min.js';
    const script = document.querySelector(`script[src="${src}"]`) || document.createElement('script');
    const finish = event => {
      script.removeEventListener('load', finish);
      script.removeEventListener('error', finish);
      if (event.type === 'load' && typeof window.tinymce?.init === 'function') {
        resolve();
      } else {
        script.remove();
        reject(new Error('TinyMCE unavailable'));
      }
    };
    script.addEventListener('load', finish);
    script.addEventListener('error', finish);
    if (!script.src) {
      script.src = src;
      document.head.appendChild(script);
    }
  }).finally(() => { pendingScript = null; });
  return pendingScript;
}
</script>

<script setup>
import {ref, onMounted, onBeforeUnmount, watch, nextTick, computed} from 'vue';
import loading from "@/components/loading/index.vue";
import {useI18n} from 'vue-i18n'
import {useUiStore} from '@/store/ui.js'
import {useSettingStore} from '@/store/setting.js'

defineExpose({
  clearEditor,
  focus,
  syncContent,
  getContent,
  setContent,
  execCommand
})

const props = defineProps({
  defValue: {
    type: String,
    default: ''
  },
  editorId: {
    type: String,
    default: () => `editor-${Date.now()}`
  }
});


const {locale, t} = useI18n()
const emit = defineEmits(['change','focus']);
const editorRef = ref(null);
const loadState = ref('');
const uiStore = useUiStore();
const settingStore = useSettingStore();

// Only a ready editor can replace this snapshot. An empty body is a valid edit.
let editor = null;
let ready = false;
let html = props.defValue ?? '';
let bookmark = null;
let focusOnInit = true;
let generation = 0;
let contentVersion = 0;

onMounted(initTinyMCE);
onBeforeUnmount(destroyEditor);

watch(() => props.defValue, value => {
  // A parent echo of our own input must not reset the caret or undo history.
  if (value !== html) setContent(value);
});

watch(() => [uiStore.dark, settingStore.lang], () => {
  if (!editor) return; // The pending script load will use the latest settings.
  if (ready) {
    syncContent(editor);
    focusOnInit = editor.hasFocus();
    try { bookmark = editor.selection.getBookmark(2, true); }
    catch { bookmark = null; }
  }
  destroyEditor();
  initTinyMCE();
});

const language = computed(() => {
  if (locale.value === 'zh' || locale.value === 'zh-CN') {
    return 'zh_CN'
  }
  if (locale.value === 'zh-Hant' || locale.value === 'zh-TW') {
    return 'zh_TW'
  }

  return 'en'
})

function clearEditor() {
  setContent('');
}

async function initTinyMCE() {
  const frame = ++generation;
  try {
    if (typeof window.tinymce?.init !== 'function') {
      loadState.value = 'loading';
      await loadScript();
      if (frame !== generation) return;
    }
    loadState.value = '';
    await nextTick(); // The retry button or spinner was in place of the textarea.
    if (frame === generation) await initEditor(frame);
  } catch {
    if (frame !== generation) return;
    loadState.value = 'failed';
    destroyEditor(); // Discard any partial instance, not the HTML or bookmark.
  }
}

function initEditor(frame) {
  return window.tinymce.init({
    target: editorRef.value,
    statusbar: false,
    height: "100%",
    //relative_urls: false,  //阻止 img标签域名和网站域名相同 自动把链接转换相对路径
    //remove_script_host: false, // 阻止删除 URL 中的域名
    forced_root_block: 'div',
    skin: `${uiStore.dark ? 'oxide-dark' : 'oxide'}`,
    content_css: `/tinymce/css/index.css,${uiStore.dark ? 'dark' : 'default'}`,
    content_style: `:root {
         --scrollbar-track-color: ${uiStore.dark ? '#141414' : '#FFFFFF'};
         --scrollbar-thumb-color: ${uiStore.dark ? '#8D9095' : '#A8ABB2'};
    }`,
    plugins: 'link image advlist lists emoticons fullscreen table preview code',
    toolbar: 'undo redo | blocks fontsize | bold italic underline strikethrough forecolor backcolor | alignleft aligncenter alignright alignjustify | bullist numlist outdent indent | blockquote hr link image table emoticons | removeformat code',
    toolbar_mode: 'scrolling',
    font_size_formats: '8px 10px 12px 14px 16px 18px 24px 36px',
    emoticons_search: false,
    schema: 'html5',
    extended_valid_elements: 'svg[*],defs[*],linearGradient[*],radialGradient[*],stop[*],path[*],rect[*],circle[*],g[*],line[*],polygon[*],polyline[*],text[*],tspan[*],use[*],symbol[*],marker[*],pattern[*],clipPath[*],mask[*],filter[*],feGaussianBlur[*],feColorMatrix[*],feBlend[*],feMerge[*],feMergeNode[*],+div[*],+span[*],+p[*],+a[*],+style[*]',
    custom_elements: 'svg,defs,linearGradient,radialGradient,stop,path,rect,circle,g,line,polygon,polyline,text,tspan,use,symbol,marker,pattern,clipPath,mask,filter,feGaussianBlur,feColorMatrix,feBlend,feMerge,feMergeNode',
    valid_children: '+body[style],+div[svg|defs|linearGradient|path|rect|circle|g|line|polygon|polyline|text|tspan|use|symbol|style],+p[svg|span|a|code|strong|em],+span[svg|span|a|code|strong|em],+a[div|span|svg|img|p]',
    language: language.value,
    language_load: true,
    menubar: false,
    license_key: 'gpl',
    noneditable_class: 'mceNonEditable',
    setup: (ed) => {
      if (frame !== generation) return;
      editor = ed;
      ed.on('input change undo redo', () => syncContent(ed));
      ed.on('focus', () => {
        if (ready && ed === editor) emit('focus', focus);
      });
    },
    // TinyMCE places the initial caret after firing 'init'. Restore it afterwards.
    init_instance_callback: (ed) => {
      if (ed !== editor || ready) return;
      applyContent();
      if (focusOnInit) ed.focus();
      if (bookmark) {
        try { ed.selection.moveToBookmark(bookmark); }
        catch { /* The restored markup may no longer contain the old selection. */ }
        bookmark = null;
      }
    },
    branding: false,
    file_picker_types: 'image',
    image_dimensions: false,
    image_description: false,
    link_title: false,
    dialog_type: 'none',
    file_picker_callback: (callback) => {
      if (!ready || frame !== generation) return;
      const ed = editor;
      const version = contentVersion;
      const active = () => ed === editor && version === contentVersion;
      const input = document.createElement('input');
      input.setAttribute('type', 'file');
      input.setAttribute('accept', 'image/*');

      input.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file || !active()) return;
        const reader = new FileReader();
        reader.onload = () => {
          if (!active()) return;
          const id = 'blobid' + (new Date()).getTime();
          const blobCache = ed.editorUpload.blobCache;
          const base64 = reader.result.split(',')[1];
          const blobInfo = blobCache.create(id, file, base64);
          blobCache.add(blobInfo);

          callback(blobInfo.blobUri(), {title: file.name});
        }
        reader.readAsDataURL(file);
      });

      input.click();
    }
  });
}

function syncContent(ed = editor) {
  if (!ready || ed !== editor) return;
  // Normal HTML serialization resolves TinyMCE's cached blob URLs before destroy.
  const content = ed.getContent();
  if (content === html) return;
  html = content;
  emit('change', html, ed.getContent({format: 'text'}));
}

function applyContent() {
  ready = false;
  editor.resetContent(html);
  // Record TinyMCE's normalized markup without treating hydration as an edit.
  html = editor.getContent();
  ready = true;
}

function focus() {
  if (ready) editor.focus();
  else focusOnInit = true;
}

function getContent() {
  return ready ? editor.getContent() : html;
}

function setContent(content) {
  contentVersion++; // A clear can happen while a picker is open on this same instance.
  html = content ?? '';
  bookmark = null;
  if (ready) applyContent();
}

function execCommand(cmd, value = null) {
  if (ready) editor.execCommand(cmd, false, value);
}

function destroyEditor() {
  generation++;
  ready = false;
  const previous = editor;
  editor = null;
  previous?.destroy();
}
</script>

<style lang="scss" scoped>
.editor-box {
  height: 100%;
  width: 100%;
}

.loading {
  margin: auto;
}

.editor-box-loading {
  display: flex;
  align-items: center;
  justify-content: center;
}

.editor-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.75rem;
  color: var(--el-text-color-primary);
}

:deep(.tox-editor-header),
:deep([data-alloy-vertical-dir="toptobottom"]) {
  background: var(--el-bg-color-overlay) !important;
  border-bottom: 1px solid var(--el-border-color-lighter) !important;
  padding: 4px 6px !important;
  margin: 0 !important;
  box-shadow: none !important;
}

:deep(.tox-toolbar), :deep(.tox-toolbar__primary) {
  background: transparent !important;
  padding: 0 !important;
  gap: 2px !important;
  display: flex !important;
  align-items: center !important;
}

:deep(.tox-toolbar__group) {
  display: inline-flex !important;
  align-items: center !important;
  gap: 2px !important;
  padding: 0 2px !important;
  margin: 0 !important;
  border: none !important;
}

/* Regular Icon Buttons */
:deep(.tox-tbtn:not(.tox-tbtn--select)) {
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  width: 28px !important;
  height: 28px !important;
  min-width: 28px !important;
  max-width: 28px !important;
  margin: 0 1px !important;
  padding: 0 !important;
  border: 1px solid transparent !important;
  border-radius: 6px !important;
  background: transparent !important;
  color: var(--el-text-color-regular) !important;
  box-sizing: border-box !important;
  line-height: 1 !important;
  cursor: pointer !important;
  overflow: hidden !important;
  transition: all 0.15s ease !important;

  .tox-icon,
  .tox-tbtn__icon-wrap,
  .tox-tbtn__icon-custom {
    display: flex !important;
    align-items: center !important;
    justify-content: center !important;
    width: 28px !important;
    height: 28px !important;
    margin: 0 auto !important;
    padding: 0 !important;
    line-height: 1 !important;
  }

  svg {
    display: block !important;
    width: 24px !important;
    height: 24px !important;
    min-width: 24px !important;
    min-height: 24px !important;
    max-width: 24px !important;
    max-height: 24px !important;
    margin: 0 auto !important;
    padding: 0 !important;
    flex-shrink: 0 !important;
    transform: scale(0.625) !important;
    transform-origin: 12px 12px !important;
    vertical-align: middle !important;
    fill: currentColor !important;
  }

  &:hover {
    background: var(--el-fill-color) !important;
    color: var(--el-color-primary) !important;
  }

  &.tox-tbtn--enabled, &[aria-pressed="true"] {
    background: var(--el-color-primary-light-9, rgba(91, 110, 245, 0.12)) !important;
    color: var(--el-color-primary) !important;
    font-weight: 600 !important;
  }

  &.tox-tbtn--disabled, &[aria-disabled="true"] {
    opacity: 0.35 !important;
    cursor: not-allowed !important;
    background: transparent !important;
  }
}

/* Select Dropdowns */
:deep(.tox-tbtn.tox-tbtn--select) {
  height: 28px !important;
  padding: 0 6px !important;
  margin: 0 1px !important;
  border: 1px solid transparent !important;
  border-radius: 6px !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 2px !important;
  color: var(--el-text-color-regular) !important;
  background: transparent !important;
  cursor: pointer !important;
  transition: all 0.15s ease !important;

  &:hover {
    background: var(--el-fill-color) !important;
    color: var(--el-color-primary) !important;
  }

  &.tox-tbtn--bespoke {
    width: 80px !important;
    min-width: 80px !important;
    max-width: 100px !important;
  }

  &[data-mce-name="table"] {
    width: 28px !important;
    min-width: 28px !important;
    max-width: 28px !important;
    padding: 0 !important;
    margin: 0 1px !important;
    justify-content: center !important;

    .tox-tbtn__select-chevron {
      display: none !important;
      width: 0 !important;
      height: 0 !important;
      visibility: hidden !important;
    }

    .tox-icon,
    .tox-tbtn__icon-wrap {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      width: 28px !important;
      height: 28px !important;
      margin: 0 auto !important;
      padding: 0 !important;

      svg {
        display: block !important;
        width: 24px !important;
        height: 24px !important;
        transform: scale(0.625) !important;
        transform-origin: 12px 12px !important;
        fill: currentColor !important;
      }
    }
  }

  .tox-tbtn__select-label {
    display: inline-block !important;
    font-size: 12px !important;
    font-weight: 500 !important;
    color: inherit !important;
    margin: 0 !important;
    padding: 0 !important;
    white-space: nowrap !important;
    overflow: hidden !important;
    text-overflow: ellipsis !important;
    line-height: 28px !important;
    text-align: left !important;
  }

  .tox-tbtn__select-chevron {
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    margin: 0 0 0 auto !important;
    padding: 0 !important;
    width: 10px !important;
    height: 10px !important;
    flex-shrink: 0 !important;

    svg {
      display: block !important;
      width: 10px !important;
      height: 10px !important;
      min-width: 10px !important;
      min-height: 10px !important;
      max-width: 10px !important;
      max-height: 10px !important;
      transform: none !important;
      margin: 0 auto !important;
      fill: currentColor !important;
    }
  }
}

/* Split Buttons */
:deep(.tox-split-button) {
  height: 28px !important;
  margin: 0 1px !important;
  padding: 0 !important;
  border-radius: 6px !important;
  display: inline-flex !important;
  align-items: center !important;
  overflow: hidden !important;
  border: 1px solid transparent !important;
  transition: all 0.15s ease !important;
  box-sizing: border-box !important;

  &:hover {
    background: var(--el-fill-color) !important;
  }

  & > .tox-tbtn,
  & > [role="presentation"]:not(.tox-split-button__chevron) {
    width: 22px !important;
    min-width: 22px !important;
    max-width: 22px !important;
    height: 28px !important;
    border-radius: 6px 0 0 6px !important;
    padding: 0 !important;
    margin: 0 !important;
    border: none !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;
    overflow: hidden !important;

    .tox-icon,
    .tox-tbtn__icon-wrap {
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      width: 22px !important;
      height: 28px !important;
      margin: 0 auto !important;
      padding: 0 !important;
    }

    svg {
      display: block !important;
      width: 24px !important;
      height: 24px !important;
      min-width: 24px !important;
      min-height: 24px !important;
      max-width: 24px !important;
      max-height: 24px !important;
      transform: scale(0.5833) !important;
      transform-origin: 12px 12px !important;
      margin: 0 auto !important;
      fill: currentColor !important;
    }
  }

  & > .tox-split-button__chevron,
  & > [role="presentation"].tox-split-button__chevron {
    width: 14px !important;
    min-width: 14px !important;
    max-width: 14px !important;
    height: 28px !important;
    border-radius: 0 6px 6px 0 !important;
    padding: 0 !important;
    margin: 0 !important;
    border: none !important;
    display: inline-flex !important;
    align-items: center !important;
    justify-content: center !important;

    &:hover {
      background: var(--el-fill-color-darker) !important;
    }

    svg {
      display: block !important;
      width: 10px !important;
      height: 10px !important;
      min-width: 10px !important;
      min-height: 10px !important;
      max-width: 10px !important;
      max-height: 10px !important;
      transform: none !important;
      margin: 0 auto !important;
      fill: currentColor !important;
    }
  }
}

:deep(.tox-separator) {
  height: 16px !important;
  width: 1px !important;
  margin: 0 4px !important;
  background: var(--el-border-color-lighter) !important;
  border: none !important;
  flex-shrink: 0 !important;
}

:deep(.tox-tbtn.tox-tbtn--select.tox-tbtn--bespoke) {
  width: 80px !important;
}

:deep(.tox.tox-tinymce.tox-fullscreen) {
  padding-right: 15px;
  padding-left: 15px;
  padding-bottom: 15px;
  background: var(--el-bg-color);
  @media (max-width: 767px) {
    padding-right: 10px;
    padding-left: 10px;
    padding-bottom: 10px;
  }
}

:deep(.tox-tinymce) {
  border: none;
  border-radius: 0;
}

:deep(.tox .tox-edit-area::before) {
  display: none;
}

</style>
