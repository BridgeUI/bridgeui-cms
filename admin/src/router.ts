import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import AppLayout from './components/AppLayout.vue'
import ListView from './views/ListView.vue'
import EditView from './views/EditView.vue'
import HomeView from './views/HomeView.vue'
import ModelsView from './views/ModelsView.vue'
import ModelBuilderView from './views/ModelBuilderView.vue'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: AppLayout,
    children: [
      { path: '', name: 'home', component: HomeView },
      // モデルビルダー（静的パスなので下の :modelUid より優先される）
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

export const router = createRouter({
  history: createWebHistory(),
  routes
})
