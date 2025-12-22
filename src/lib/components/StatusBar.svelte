<script lang="ts">
  export let status: string = '준비됨';
  export let isProcessing: boolean = false;
</script>

<div class="flex items-center gap-3 px-4 py-2 bg-gray-800 text-white text-sm">
  {#if isProcessing}
    <div class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
  {:else}
    <div class="w-2 h-2 bg-green-400 rounded-full"></div>
  {/if}
  <span>{status}</span>
</div>
