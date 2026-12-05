import { mountGenuiChart } from './genui-chart-runtime.mjs'
import { registerGenuiChartMounter } from './genui-chart-loader.mjs'

registerGenuiChartMounter(mountGenuiChart)
