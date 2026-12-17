<template>
  <div class="app-shell">
    <a class="skip-link" href="#main-content">跳到主要内容</a>

    <aside class="app-sidebar">
      <RouterLink class="app-brand" to="/" aria-label="BiliDownloader 下载工作台">
        <span class="brand-mark"><el-icon><Download /></el-icon></span>
        <span>BiliDownloader</span>
      </RouterLink>

      <el-button type="primary" class="sidebar-new" :icon="Plus" @click="openNewDownload">
        新建下载
      </el-button>

      <nav class="sidebar-nav" aria-label="任务分类">
        <ul class="nav-list">
          <li v-for="item in navItems" :key="item.key">
            <button
              type="button"
              class="nav-item"
              :aria-current="downloadStore.activeTaskView === item.key ? 'page' : undefined"
              @click="downloadStore.setActiveTaskView(item.key)"
            >
              <el-icon class="nav-icon" aria-hidden="true"><component :is="item.icon" /></el-icon>
              <span class="nav-label">{{ item.label }}</span>
              <span class="nav-count">{{ viewCounts[item.key] }}</span>
            </button>
          </li>
        </ul>
      </nav>

      <div class="sidebar-footer">
        <div v-if="userStore.isLoggedIn" class="account-row">
          <el-avatar :size="30" :src="userStore.user?.avatar_url || undefined">
            {{ userAvatarFallback }}
          </el-avatar>
          <span class="account-name">{{ userStore.user?.username }}</span>
        </div>
        <el-button
          v-if="userStore.isLoggedIn"
          class="sidebar-action"
          text
          :icon="SwitchButton"
          @click="handleUserCommand('logout')"
        >退出登录</el-button>
        <el-button v-else class="sidebar-action" text :icon="User" @click="showLoginDialog = true">
          登录 B 站
        </el-button>
        <div class="sidebar-tools">
          <el-button class="sidebar-action" text :icon="Setting" @click="showSettingsDialog = true">设置</el-button>
          <el-button
            class="theme-toggle"
            text
            circle
            :icon="darkTheme ? Sunny : Moon"
            :aria-label="darkTheme ? '切换到浅色主题' : '切换到深色主题'"
            :title="darkTheme ? '切换到浅色主题' : '切换到深色主题'"
            @click="toggleTheme"
          />
        </div>
        <div class="sidebar-meta">
          <RouterLink class="sidebar-about" to="/about">关于 BiliDownloader</RouterLink>
          <span>v{{ appVersion }}</span>
        </div>
      </div>
    </aside>

    <main id="main-content" class="app-main" tabindex="-1">
      <div class="app-main-inner">
        <div v-if="createdTaskIds.length" class="task-notice">
          <p role="status">已添加 {{ createdTaskIds.length }} 个下载任务。</p>
          <ElButton type="primary" link @click="viewCreatedTasks">查看任务</ElButton>
          <ElButton text @click="createdTaskIds = []">关闭通知</ElButton>
        </div>
        <RouterView v-slot="{ Component }">
          <component
            :is="Component"
            v-bind="route.name === 'Home' ? { newTaskIds: taskViewIds } : {}"
            @new-download="openNewDownload"
            @clear-new-tasks="taskViewIds = []"
          />
        </RouterView>
      </div>
    </main>

    <!-- 新建下载对话框 -->
    <el-dialog
      v-model="showNewDownloadDialog"
      title="新建下载"
      width="min(650px, calc(100% - 32px))" class="app-dialog"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="!creatingDownload"
      :show-close="!creatingDownload"
      @opened="focusDownloadInput"
    >
      <NewDownloadForm
        ref="newDownloadForm"
        :open="showNewDownloadDialog"
        @success="onDownloadSuccess"
        @cancel="showNewDownloadDialog = false"
        @creating="creatingDownload = $event"
      />
    </el-dialog>

    <!-- 设置对话框（全局） -->
    <el-dialog
      v-model="showSettingsDialog"
      title="下载设置"
      width="min(620px, calc(100% - 32px))" class="app-dialog"
      destroy-on-close
    >
      <DownloadSettingsForm @success="onSettingsSaved" @cancel="showSettingsDialog = false" />
    </el-dialog>
    
    <!-- 登录对话框 - 只使用B站二维码登录 -->
    <el-dialog
      v-model="showLoginDialog"
      title="B站账号登录"
      width="min(420px, calc(100% - 32px))" class="app-dialog"
      :close-on-click-modal="false"
      :destroy-on-close="true"
      @opened="handleBilibiliLogin"
      @closed="cancelBilibiliLogin"
    >
      <div class="bilibili-login-dialog">
        <div v-if="!qrcodeInfo" class="loading-qrcode">
          <el-icon class="loading-icon" :size="48"><Loading /></el-icon>
          <p>正在获取登录二维码...</p>
        </div>
        
        <div v-else class="qrcode-content">
          <div class="qrcode-image">
            <img :src="qrcodeInfo.qrcode_img" alt="B站登录二维码" />
          </div>
          <div class="qrcode-status">
            <el-alert
              :title="loginStatus.title"
              :type="loginStatus.type"
              :description="loginStatus.description"
              :closable="false"
              center
            />
          </div>
          <div class="qrcode-actions">
            <el-button @click="showLoginDialog = false">取消</el-button>
            <el-button type="primary" @click="refreshQrcode" :loading="refreshingQrcode">
              刷新二维码
            </el-button>
          </div>
        </div>
      </div>
    </el-dialog>
    
    <!-- 全局通知 -->
    <GlobalNotification />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, reactive, watchEffect, onMounted, onUnmounted, markRaw } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElButton, ElMessage } from 'element-plus'
import {
  CircleCheck, Clock, Download, List, Loading, Moon, Plus, Setting, Sunny, SwitchButton, User, VideoPause, Warning
} from '@element-plus/icons-vue'
import QRCode from 'qrcode'
import { useUserStore } from '@/stores/user'
import { useDownloadStore, type TaskView } from '@/stores/download'
import { api } from '@/utils/api'
import NewDownloadForm from '@/components/download/NewDownloadForm.vue'
import DownloadSettingsForm from '@/components/download/SettingsForm.vue'
import GlobalNotification from '@/components/common/GlobalNotification.vue'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const downloadStore = useDownloadStore()

const navItems = [
  { key: 'all' as TaskView, label: '全部任务', icon: markRaw(List) },
  { key: 'downloading' as TaskView, label: '下载中', icon: markRaw(Download) },
  { key: 'pending' as TaskView, label: '等待中', icon: markRaw(Clock) },
  { key: 'paused' as TaskView, label: '已暂停', icon: markRaw(VideoPause) },
  { key: 'completed' as TaskView, label: '已完成', icon: markRaw(CircleCheck) },
  { key: 'failed' as TaskView, label: '失败', icon: markRaw(Warning) }
]

const viewCounts = computed<Record<TaskView, number>>(() => ({
  all: downloadStore.tasks.length,
  downloading: downloadStore.activeTasks,
  pending: downloadStore.pendingTasks.length,
  paused: downloadStore.pausedTasks.length,
  completed: downloadStore.completedTasks.length,
  failed: downloadStore.failedTasks.length
}))

// 状态
const showNewDownloadDialog = ref(false)
const newDownloadForm = ref<InstanceType<typeof NewDownloadForm>>()
const creatingDownload = ref(false)
const createdTaskIds = ref<string[]>([])
const taskViewIds = ref<string[]>([])
const showSettingsDialog = ref(false)
const showLoginDialog = ref(false)

// B站二维码登录状态
const qrcodeInfo = ref<any>(null)
const loginStatus = reactive({
  title: '等待扫描',
  description: '请使用B站APP扫描二维码',
  type: 'info' as 'info' | 'success' | 'warning' | 'error'
})
const checkLoginTimer = ref<ReturnType<typeof setTimeout> | null>(null)
const refreshingQrcode = ref(false)

const appVersion = ref('dev')
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
const selectedTheme = ref(themeMeta?.content || 'light dark')
const systemDark = ref(systemTheme.matches)
const darkTheme = computed(() => selectedTheme.value === 'dark' || (
  selectedTheme.value !== 'light' && systemDark.value
))

watchEffect(() => {
  if (themeMeta) themeMeta.content = selectedTheme.value
  document.documentElement.classList.toggle('dark', darkTheme.value)
})

const syncSystemTheme = (event: MediaQueryListEvent) => {
  systemDark.value = event.matches
}

const syncStoredTheme = (event: StorageEvent) => {
  if (event.key === 'app-theme' || event.key === null) {
    selectedTheme.value = event.newValue === 'light' || event.newValue === 'dark'
      ? event.newValue
      : 'light dark'
  }
}

const userAvatarFallback = computed(() => userStore.user?.username?.trim().charAt(0).toUpperCase() || 'B')

// 方法
const handleUserCommand = async (command: string) => {
  if (command === 'logout') {
    await userStore.logout()
    ElMessage.success('已退出登录')
  }
}

const toggleTheme = () => {
  const nextDark = !darkTheme.value
  selectedTheme.value = nextDark === systemDark.value ? 'light dark' : nextDark ? 'dark' : 'light'

  try {
    if (selectedTheme.value === 'light dark') {
      localStorage.removeItem('app-theme')
    } else {
      localStorage.setItem('app-theme', selectedTheme.value)
    }
  } catch {
    // The selected scheme still applies if storage is unavailable.
  }
}

const openNewDownload = () => {
  showNewDownloadDialog.value = true
}

const focusDownloadInput = () => newDownloadForm.value?.focusUrl()

const onDownloadSuccess = (taskIds: string[]) => {
  showNewDownloadDialog.value = false
  createdTaskIds.value = [...createdTaskIds.value, ...taskIds]
}

const viewCreatedTasks = async () => {
  taskViewIds.value = createdTaskIds.value
  createdTaskIds.value = []
  if (route.name !== 'Home') await router.push('/')
}

const onSettingsSaved = async () => {
  showSettingsDialog.value = false
  try {
    await downloadStore.fetchTasks()
    await downloadStore.fetchStats()
  } catch (error) {
    console.warn('刷新任务列表失败:', error)
  }
}

// B站二维码登录方法
const handleBilibiliLogin = async () => {
  qrcodeInfo.value = null
  loginStatus.title = '等待扫描'
  loginStatus.description = '正在获取二维码...'
  loginStatus.type = 'info'
  
  try {
    await getBilibiliQrcode()
    startCheckingLoginStatus()
  } catch (error: any) {
    ElMessage.error(error.message || '获取二维码失败')
  }
}

const getBilibiliQrcode = async () => {
  // 调用后端API获取B站真实二维码
  const response = await api.post('/auth/bilibili/qrcode')
  
  // 从B站API返回的数据
  const qrcode_url = response.qrcode_url  // B站给的URL（不是图片）
  const qrcode_key = response.qrcode_key
  
  const qrcode_img = await QRCode.toDataURL(qrcode_url, {
    width: 200,
    margin: 1,
    errorCorrectionLevel: 'M'
  })
  
  qrcodeInfo.value = {
    qrcode_img,
    qrcode_url,
    qrcode_key,
    expires_in: response.expires_in || 180
  }
  
  loginStatus.title = '等待扫描'
  loginStatus.description = '请使用B站APP扫描二维码登录'
  loginStatus.type = 'info'
}

const startCheckingLoginStatus = () => {
  stopCheckingLoginStatus()
  checkLoginTimer.value = setTimeout(async () => {
    checkLoginTimer.value = null
    await checkLoginStatus()
  }, 3000)
}

const checkLoginStatus = async () => {
  if (!qrcodeInfo.value?.qrcode_key) return
  
  try {
    const response = await api.post('/auth/bilibili/check-login', {
      qrcode_key: qrcodeInfo.value.qrcode_key
    })
    
    // 更新登录状态显示
    switch (response.status) {
      case 'scanning':
        loginStatus.title = '等待扫描'
        loginStatus.description = '请使用B站APP扫描二维码'
        loginStatus.type = 'info'
        break
      case 'confirming':
        loginStatus.title = '已扫描'
        loginStatus.description = '请在手机端确认登录'
        loginStatus.type = 'warning'
        break
      case 'cancelled':
        loginStatus.title = '已取消'
        loginStatus.description = '扫码登录已取消，点击刷新按钮重新获取'
        loginStatus.type = 'error'
        stopCheckingLoginStatus()
        break
      case 'expired':
        loginStatus.title = '二维码已过期'
        loginStatus.description = '请点击刷新按钮重新获取二维码'
        loginStatus.type = 'warning'
        stopCheckingLoginStatus()
        break
      case 'success':
        loginStatus.title = '登录成功'
        loginStatus.description = '正在获取用户信息...'
        loginStatus.type = 'success'
        stopCheckingLoginStatus()

        if (response.user) {
          userStore.setUser(response.user)
        } else {
          await userStore.fetchUserInfo()
        }
        showLoginDialog.value = false
        qrcodeInfo.value = null
        ElMessage.success('B站账号登录成功')
        break
      case 'error':
        loginStatus.title = '登录失败'
        loginStatus.description = response.message || '检查登录状态失败，请刷新二维码重试'
        loginStatus.type = 'error'
        stopCheckingLoginStatus()
        break
      default:
        if (response.message) {
          loginStatus.title = '登录状态异常'
          loginStatus.description = response.message
          loginStatus.type = 'warning'
        }
    }

    if (['scanning', 'confirming'].includes(response.status)) {
      startCheckingLoginStatus()
    }
  } catch (error: any) {
    console.error('检查登录状态失败:', error)
    loginStatus.title = '网络异常'
    loginStatus.description = error.message || '暂时无法检查登录状态，正在重试'
    loginStatus.type = 'warning'
    startCheckingLoginStatus()
  }
}

const stopCheckingLoginStatus = () => {
  if (checkLoginTimer.value) {
    clearTimeout(checkLoginTimer.value)
    checkLoginTimer.value = null
  }
}

const refreshQrcode = async () => {
  refreshingQrcode.value = true
  
  try {
    await getBilibiliQrcode()
    startCheckingLoginStatus()
  } catch (error) {
    ElMessage.error('刷新二维码失败')
  } finally {
    refreshingQrcode.value = false
  }
}

const cancelBilibiliLogin = () => {
  stopCheckingLoginStatus()
  qrcodeInfo.value = null
}

const stopTaskUpdates = downloadStore.setupTaskUpdates()

// 初始化
onMounted(async () => {
  systemTheme.addEventListener('change', syncSystemTheme)
  window.addEventListener('storage', syncStoredTheme)
  if (window.electronAPI) {
    try {
      const appInfo = await window.electronAPI.getAppInfo()
      if (appInfo.version) {
        appVersion.value = appInfo.version
      }
    } catch (error) {
      console.warn('获取应用版本失败:', error)
    }
  }

  const session = await userStore.validateSession()
  if (session.status === 'offline') {
    console.info('当前网络不可用，已跳过账号有效性检查')
  }
})

onUnmounted(() => {
  systemTheme.removeEventListener('change', syncSystemTheme)
  window.removeEventListener('storage', syncStoredTheme)
  stopTaskUpdates()
  if (checkLoginTimer.value) {
    clearTimeout(checkLoginTimer.value)
  }
})
</script>

<style scoped lang="scss">
.app-shell {
  display: grid;
  grid-template-columns: 224px minmax(0, 1fr);
  min-height: 100dvh;
}

.skip-link {
  position: fixed;
  inset-block-start: 8px;
  inset-inline-start: 8px;
  z-index: 100;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  box-shadow: 0 4px 16px rgb(0 0 0 / 0.18);
  transform: translateY(-200%);

  &:focus-visible {
    transform: translateY(0);
  }
}

.app-sidebar {
  position: sticky;
  inset-block-start: 0;
  display: flex;
  flex-direction: column;
  gap: 14px;
  block-size: 100dvh;
  padding: 16px 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  border-inline-end: 1px solid var(--line);
  background: var(--surface);
}

.app-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 2px 4px;
  color: var(--ink);
  text-decoration: none;
  font-size: 17px;
  font-weight: 750;
  letter-spacing: -0.025em;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #123c34;
  color: #c6f5de;
  font-size: 19px;
}

.sidebar-new {
  width: 100%;
  min-height: 36px;
}

.sidebar-nav {
  flex: 1 1 auto;
  min-block-size: 0;
}

.nav-list {
  display: grid;
  gap: 3px;
  list-style: none;
}

.nav-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  min-height: 34px;
  padding: 7px 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--muted);
  font: inherit;
  text-align: start;
  cursor: pointer;

  &:hover {
    background: var(--surface-raised);
    color: var(--ink);
  }

  &[aria-current='page'] {
    background: var(--accent-soft);
    color: var(--ink);
    font-weight: 700;
    box-shadow: inset 3px 0 0 var(--accent);
  }
}

.nav-icon {
  flex: none;
  font-size: 15px;
}

.nav-label {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.nav-count {
  flex: none;
  min-width: 22px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--surface-raised);
  color: var(--muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.nav-item[aria-current='page'] .nav-count {
  background: var(--surface);
  color: var(--ink);
}

.sidebar-footer {
  display: grid;
  gap: 6px;
  margin-block-start: auto;
  padding-block-start: 12px;
  border-block-start: 1px solid var(--line);

  :deep(.el-button + .el-button) {
    margin-left: 0;
  }
}

.account-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding-inline: 4px;
}

.account-name {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-weight: 600;
}

.sidebar-action {
  justify-content: flex-start;
  width: 100%;
  color: var(--muted);
}

.sidebar-tools {
  display: flex;
  align-items: center;
  gap: 4px;

  .sidebar-action {
    flex: 1 1 auto;
    width: auto;
  }
}

.theme-toggle {
  flex: none;
}

.sidebar-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding-inline: 4px;
  color: var(--muted);
  font-size: 12px;

  a {
    color: inherit;
    text-underline-offset: 3px;
  }
}

.app-main {
  min-inline-size: 0;
  padding: clamp(16px, 2.5vw, 30px);
}

.app-main-inner {
  display: flex;
  flex-direction: column;
  gap: 18px;
  width: min(100%, 1440px);
  margin-inline: auto;
}

@media (max-width: 760px) {
  .app-shell {
    grid-template-columns: minmax(0, 1fr);
  }

  .app-sidebar {
    position: static;
    block-size: auto;
    border-inline-end: 0;
    border-block-end: 1px solid var(--line);
  }

  .nav-list {
    display: flex;
    flex-wrap: wrap;
  }

  .nav-item {
    width: auto;
  }

  .sidebar-footer {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: center;
  }

  .sidebar-meta {
    grid-column: 1 / -1;
  }
}

.task-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);

  :deep(.el-button + .el-button) { margin-left: 0; }
}

.bilibili-login-dialog {
  text-align: center;

  .loading-qrcode {
    padding-block: 32px;
    color: var(--muted);
  }

  .loading-icon {
    color: var(--accent);
    margin-bottom: 12px;
  }

  .qrcode-image img {
    width: 200px;
    height: 200px;
    border: 1px solid var(--line);
    border-radius: 12px;
  }

  .qrcode-status {
    margin-block: 14px;
  }

  .qrcode-actions {
    display: flex;
    justify-content: center;
  }
}
</style>
