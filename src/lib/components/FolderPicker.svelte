<script lang="ts">
  import { open } from '@tauri-apps/plugin-dialog';
  
  export let label: string = '폴더';
  export let path: string = '';
  export let disabled: boolean = false;
  export let onSelect: (path: string) => void = () => {};

  async function selectFolder() {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: `${label} 선택`,
      });
      
      if (selected && typeof selected === 'string') {
        path = selected;
        onSelect(selected);
      }
    } catch (error) {
      console.error('폴더 선택 오류:', error);
    }
  }
</script>

<div class="flex items-center gap-2">
  <label for="folder-{label}" class="text-sm font-medium text-gray-700 w-20 shrink-0">{label}:</label>
  <input
    id="folder-{label}"
    type="text"
    bind:value={path}
    {disabled}
    readonly
    class="flex-1 px-3 py-2 text-sm border border-gray-300 rounded-md bg-gray-50
           focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent
           disabled:bg-gray-100 disabled:text-gray-500"
    placeholder="폴더를 선택하세요"
  />
  <button
    on:click={selectFolder}
    {disabled}
    class="px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-md
           hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500
           disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors"
  >
    찾아보기
  </button>
</div>
