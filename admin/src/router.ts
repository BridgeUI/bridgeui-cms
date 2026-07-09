import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import AppLayout from './components/AppLayout.vue'
import ListView from './views/ListView.vue'
import EditView from './views/EditView.vue'
import HomeView from './views/HomeView.vue'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    component: AppLayout,
    children: [
      { path: '', name: 'home', component: HomeView },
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
