<script lang="ts">
  import type { FailedFile } from '$lib/stores/appState';
  
  export let files: FailedFile[] = [];
  export let onClear: () => void = () => {};

  $: foundCount = files.filter(f => f.found).length;
  $: notFoundCount = files.filter(f => !f.found).length;
</script>

<div class="flex flex-col h-full border border-gray-300 rounded-lg overflow-hidden bg-white">
  <!-- Header -->
  <div class="flex items-center justify-between px-4 py-2 bg-gray-100 border-b border-gray-300">
    <h3 class="text-sm font-medium text-gray-700">
      실패한 파일 목록
      {#if files.length > 0}
        <span class="text-gray-500">({files.length}개)</span>
      {/if}
    </h3>
    {#if files.length > 0}
      <button
        on:click={onClear}
        class="text-xs text-red-600 hover:text-red-800 transition-colors"
      >
        목록 지우기
      </button>
    {/if}
  </div>
  
  <!-- File List -->
  <div class="flex-1 overflow-y-auto">
    {#if files.length === 0}
      <div class="flex items-center justify-center h-full text-gray-400 text-sm">
        실패한 파일 목록이 없습니다
      </div>
    {:else}
      <ul class="divide-y divide-gray-200">
        {#each files as file}
          <li class="flex items-center justify-between px-4 py-2 hover:bg-gray-50">
            <span class="text-sm text-gray-700 truncate flex-1" title={file.name}>
              {file.name}
            </span>
            <span class={`text-xs px-2 py-1 rounded ${
              file.found 
                ? 'bg-green-100 text-green-700' 
                : 'bg-red-100 text-red-700'
            }`}>
              {file.found ? '찾음' : '없음'}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
  
  <!-- Footer Stats -->
  {#if files.length > 0}
    <div class="px-4 py-2 bg-gray-50 border-t border-gray-300 text-xs text-gray-600">
      <span class="text-green-600">{foundCount}개 찾음</span>
      {#if notFoundCount > 0}
        <span class="mx-2">|</span>
        <span class="text-red-600">{notFoundCount}개 없음</span>
      {/if}
    </div>
  {/if}
</div>
