<script lang="ts">
  import logo from '../../itei-design-system/assets/Logo/itei-logo.png'
  let { year, week }: { year: number; week: number } = $props()
</script>
<div class="radar-cover" aria-hidden="true">
  <div class="radar-paper">
    <img class="radar-logo" src={logo} alt="" />
    <div class="radar-masthead"><span>行业雷达 · 周刊</span><span>ITEI</span></div>
    <div class="radar-cover-title">国内医疗装备<br />产业雷达</div>
    <div class="radar-edition"><span>{year} 年</span><strong>第 <b>{week}</b> 周</strong></div>
    <div class="radar-cover-rule"></div>
    <div class="radar-publisher">机械工业仪器仪表<br />综合技术经济研究所</div>
  </div>
</div>
