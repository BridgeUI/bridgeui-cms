import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw
} from 'vue-router'
import AppLayout from './components/AppLayout.vue'
import SpaceLayout from './components/SpaceLayout.vue'
import ListView from './views/ListView.vue'
import EditView from './views/EditView.vue'
import HomeView from './views/HomeView.vue'
import ModelsView from './views/ModelsView.vue'
import ModelBuilderView from './views/ModelBuilderView.vue'
import SpacesView from './views/SpacesView.vue'
import AppsView from './views/AppsView.vue'
import MembersView from './views/MembersView.vue'
import AssetsView from './views/AssetsView.vue'
import SpaceSettingsView from './views/SpaceSettingsView.vue'
import AppSettingsView from './views/AppSettingsView.vue'
import { LEGACY_APP_UID, LEGACY_SPACE_UID, setCurrentSpaceApp } from './space'

/** 旧 URL（Phase 1 の / 直下）→ /s/yuji/a/profile/... の互換リダイレクト */
const legacyPrefix = `/s/${LEGACY_SPACE_UID}/a/${LEGACY_APP_UID}`

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/spaces' },
  { path: '/spaces', name: 'spaces', component: SpacesView },

  {
    path: '/s/:spaceUid',
    component: SpaceLayout,
    props: true,
    children: [
      { path: '', name: 'space-home', component: AppsView },
      { path: 'assets', name: 'space-assets', component: AssetsView },
      { path: 'members', name: 'space-members', component: MembersView },
      { path: 'settings', name: 'space-settings', component: SpaceSettingsView },
      {
        path: 'a/:appUid',
        component: AppLayout,
        children: [
          { path: '', name: 'home', component: HomeView },
          // 静的パス（下の :modelUid より優先される）
          { path: 'settings', name: 'app-settings', component: AppSettingsView },
          { path: 'models', name: 'models', component: ModelsView },
          { path: 'models/new', name: 'model-new', component: ModelBuilderView },
          {
            path: 'models/:modelUid',
            name: 'model-edit',
            component: ModelBuilderView,
            props: true
          },
          // コンテンツ
          { path: ':modelUid', name: 'list', component: ListView, props: true },
          {
            path: ':modelUid/new',
            name: 'create',
            component: EditView,
            props: true
          },
          {
            path: ':modelUid/:id',
            name: 'edit',
            component: EditView,
            props: true
          }
        ]
      }
    ]
  },

  // ---- 旧 URL 形式の互換リダイレクト（yuji/profile 固定時代のパス） ----
  { path: '/models', redirect: `${legacyPrefix}/models` },
  { path: '/models/new', redirect: `${legacyPrefix}/models/new` },
  {
    path: '/models/:modelUid',
    redirect: (to) => `${legacyPrefix}/models/${to.params.modelUid}`
  },
  {
    path: '/:modelUid',
    redirect: (to) => `${legacyPrefix}/${to.params.modelUid}`
  },
  {
    path: '/:modelUid/new',
    redirect: (to) => `${legacyPrefix}/${to.params.modelUid}/new`
  },
  {
    path: '/:modelUid/:id',
    redirect: (to) => `${legacyPrefix}/${to.params.modelUid}/${to.params.id}`
  }
]

export const router = createRouter({
  history: createWebHistory(),
  routes
})

// 現在のスペース/App（models.ts / content.ts / assets.ts が参照）を
// ルートパラメータから設定する
router.beforeEach((to) => {
  const spaceUid = typeof to.params.spaceUid === 'string' ? to.params.spaceUid : ''
  const appUid = typeof to.params.appUid === 'string' ? to.params.appUid : ''
  setCurrentSpaceApp(spaceUid, appUid)
})
