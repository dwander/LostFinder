<script lang="ts">
  interface Props {
    status?: string;
    isProcessing?: boolean;
    progress?: number | null;
  }

  let { status = '준비됨', isProcessing = false, progress = null }: Props = $props();
</script>

<div class="relative flex items-center gap-3 px-4 py-2 bg-gray-800 text-white text-sm overflow-hidden">
  {#if progress !== null && progress >= 0}
    <div
      class="absolute inset-0 bg-green-600 transition-all duration-150 ease-out"
      style="width: {progress}%"
    ></div>
  {/if}
  <div class="relative flex items-center gap-3 z-10">
    {#if isProcessing}
      <div class="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
    {:else}
      <div class="w-2 h-2 bg-green-400 rounded-full"></div>
    {/if}
    <span>{status}</span>
  </div>
</div>
