import PropTypes from 'prop-types'
import { FunctionLibrary } from '../../browser-assistant/FunctionLibrary.jsx'

/**
 * ToolsTab - the Functions section: reusable page, selection, and rewrite
 * functions with their entrypoints and portable JSON import/export.
 */
export function ToolsTab({ config, updateConfig, configReadState = 'ready' }) {
  return (
    <div className="space-y-4">
      <FunctionLibrary
        config={config}
        updateConfig={updateConfig}
        configReadState={configReadState}
      />
    </div>
  )
}

ToolsTab.propTypes = {
  config: PropTypes.object.isRequired,
  updateConfig: PropTypes.func.isRequired,
  configReadState: PropTypes.string,
}
