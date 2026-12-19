<script setup>
import Sidebar from './Sidebar.vue'
import TopBar from './TopBar.vue'
import AnnouncementPopup from './AnnouncementPopup.vue'
import ScrollButtons from './ScrollButtons.vue'
</script>

<template>
  <div class="flex min-h-screen">
    <Sidebar />
    <div class="flex-1 flex flex-col">
      <TopBar />
      <main class="flex-1 px-6 pb-6 pt-2">
        <RouterView />
      </main>
    </div>
    <AnnouncementPopup />
    <ScrollButtons />
  </div>
</template>
