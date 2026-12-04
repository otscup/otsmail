<template>
  <!-- /files（含 /get、/p 别名）：未登录展示公开取件页，登录后仍是文件柜 -->
  <FilesView v-if="authed"/>
  <PickupView v-else/>
</template>

<script setup>
import { ref } from 'vue'
import { hasToken } from '@/utils/token-store.js'
import FilesView from '@/views/files/index.vue'
import PickupView from '@/views/pickup/index.vue'

const authed = ref(hasToken())
</script>
