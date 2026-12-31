<template>
  <emailScroll ref="scroll"
               :cancel-success="cancelStar"
               :star-success="addStar"
               :getEmailList="getEmailList"
               :emailDelete="emailDelete"
               :star-add="starAdd"
               :star-cancel="starCancel"
               :time-sort="params.timeSort"
               :email-read="emailRead"
               :show-unread="true"
               :type="'snoozed'"
               actionLeft="4px"
               @jump="jumpContent"
  >
    <template #first>
      <Icon class="icon" @click="changeTimeSort" icon="material-symbols-light:timer-arrow-down-outline"
            v-if="params.timeSort === 0" width="28" height="28"/>
      <Icon class="icon" @click="changeTimeSort" icon="material-symbols-light:timer-arrow-up-outline" v-else
            width="28" height="28"/>
    </template>

  </emailScroll>
</template>

<script setup>
import {useAccountStore} from "@/store/account.js";
import {useEmailStore} from "@/store/email.js";
import emailScroll from "@/components/email-scroll/index.vue"
import {emailDelete, emailRead} from "@/request/email.js";
import {starAdd, starCancel} from "@/request/star.js";
import {reactive, ref, watch} from "vue";
import {Icon} from "@iconify/vue";

import { useMailboxList } from '@/utils/use-email-polling.js';

defineOptions({
  name: 'snoozed'
})

const emailStore = useEmailStore();
const accountStore = useAccountStore();
const scroll = ref({})
const params = reactive({
  timeSort: 0,
})

watch([() => accountStore.currentAccountId, () => accountStore.currentAccount.allReceive], () => {
  scroll.value.refreshList();
})

function changeTimeSort() {
  params.timeSort = params.timeSort ? 0 : 1
  scroll.value.refreshList();
}

function jumpContent(email) {
  emailStore.openEmail(email, {
    delType: 'logic',
    showUnread: true,
    showStar: true,
    showReply: true,
    routeName: 'snoozed'
  });
}

const getEmailList = useMailboxList(scroll, params, 'snoozed', 'snoozed')

function addStar(email) {
  emailStore.starScroll?.addItem(email)
}

function cancelStar(email) {
  emailStore.starScroll?.deleteEmail([email.emailId])
}

</script>
<style>
.icon {
  cursor: pointer;
}
</style>
