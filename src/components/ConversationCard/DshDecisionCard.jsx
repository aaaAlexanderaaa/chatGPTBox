import { useState } from 'react'
import PropTypes from 'prop-types'
import Browser from 'webextension-polyfill'
import { useTranslation } from 'react-i18next'
import { cockpitHrefForSession, buildQuestionAnswers } from './dsh-decision-state.mjs'

export function DshWorkspacePicker({ dshWorkspaces, onSelectWorkspace, onReload }) {
  const { t } = useTranslation()
  return (
    <div role="status" className="p-3">
      <label>
        {t('DeepSeek Harness workspace')}
        <select
          value=""
          disabled={!dshWorkspaces?.items?.length}
          onChange={(event) => {
            const workspaceId = event.target.value
            if (!workspaceId) return
            onSelectWorkspace(workspaceId, dshWorkspaces.endpoint)
          }}
        >
          <option value="">{t('Choose a workspace')}</option>
          {(dshWorkspaces?.items || []).map((item) => (
            <option key={item.workspaceId} value={item.workspaceId}>
              {item.title || item.path || item.workspaceId}
            </option>
          ))}
        </select>
      </label>
      <p>
        {t(
          !dshWorkspaces
            ? 'Loading workspaces...'
            : dshWorkspaces.error ||
                (dshWorkspaces.items.length
                  ? 'Your question will start after you choose a workspace.'
                  : 'No workspace is available. Create one in the full client.'),
        )}
      </p>
      <button type="button" onClick={onReload}>
        {t('Retry')}
      </button>
      <a href={Browser.runtime.getURL('dsh.html')} target="_blank" rel="noreferrer">
        {t('Open full client')}
      </a>
    </div>
  )
}

DshWorkspacePicker.propTypes = {
  dshWorkspaces: PropTypes.object,
  onSelectWorkspace: PropTypes.func.isRequired,
  onReload: PropTypes.func.isRequired,
}

// Floating approval/question card (D-5): the floating window grows organs
// for L3 engines — the loudest element on the surface while pending.
export function DshDecisionCard({ decision, onRespond, onCancelQuestion }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState({})
  const [custom, setCustom] = useState({})
  const amberBorder = '#d97706'
  const amberButton = '#b45309'

  if (decision.kind === 'approval') {
    return (
      <div
        style={{
          border: `1px solid ${amberBorder}`,
          borderRadius: '8px',
          padding: '10px 12px',
          margin: '8px 0',
          background: 'var(--card, #fff)',
          color: 'var(--foreground, #1f2937)',
        }}
      >
        <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
          <span style={{ color: amberBorder }}>⚠</span> {t('The agent is waiting for you')} ·{' '}
          {decision.toolName}
        </div>
        <pre
          style={{
            margin: '0 0 8px',
            padding: '8px',
            maxHeight: '160px',
            overflow: 'auto',
            fontSize: '12px',
            whiteSpace: 'pre-wrap',
            background: 'var(--secondary, #f5f5f5)',
            borderRadius: '6px',
          }}
        >
          {decision.args || '(arguments not captured)'}
        </pre>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            style={{
              fontSize: '13px',
              padding: '5px 12px',
              borderRadius: '6px',
              border: 'none',
              background: amberButton,
              color: '#fff',
              cursor: 'pointer',
            }}
            onClick={() => onRespond(decision, 'allowed-once')}
          >
            {t('Allow once')}
          </button>
          <button
            type="button"
            style={{
              fontSize: '13px',
              padding: '5px 12px',
              borderRadius: '6px',
              border: '1px solid var(--border, #ddd)',
              background: 'transparent',
              color: 'var(--foreground, inherit)',
              cursor: 'pointer',
            }}
            onClick={() => onRespond(decision, 'rejected')}
          >
            {t('Reject')}
          </button>
          <a
            href={cockpitHrefForSession(Browser.runtime.getURL('dsh.html'), decision.sessionId)}
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: '12px', alignSelf: 'center', marginLeft: 'auto' }}
          >
            {t('Open DeepSeek Harness')}
          </a>
        </div>
      </div>
    )
  }

  const submit = () => {
    onRespond(decision, buildQuestionAnswers(decision.questions, selected, custom))
  }

  return (
    <div
      style={{
        border: `1px solid ${amberBorder}`,
        borderRadius: '8px',
        padding: '10px 12px',
        margin: '8px 0',
        background: 'var(--card, #fff)',
        color: 'var(--foreground, #1f2937)',
      }}
    >
      <div style={{ fontSize: '12px', fontWeight: 600, marginBottom: '6px' }}>
        <span style={{ color: amberBorder }}>?</span> {t('The agent is asking')}
      </div>
      {(decision.questions || []).map((question) => (
        <div key={question.id} style={{ marginBottom: '6px' }}>
          {question.header && (
            <p style={{ fontSize: '12px', margin: '0 0 2px' }}>{question.header}</p>
          )}
          <p style={{ fontSize: '13px', margin: '0 0 4px' }}>{question.question}</p>
          {question.options && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
              {question.options.map((option) => {
                const picked = (selected[question.id] || []).includes(option.label)
                return (
                  <label key={option.label} style={{ fontSize: '13px', cursor: 'pointer' }}>
                    <input
                      type={question.multiSelect ? 'checkbox' : 'radio'}
                      name={`fw-q-${decision.rpcId}-${question.id}`}
                      checked={picked}
                      onChange={() =>
                        setSelected((prev) => {
                          const current = prev[question.id] || []
                          if (question.multiSelect) {
                            return {
                              ...prev,
                              [question.id]: picked
                                ? current.filter((label) => label !== option.label)
                                : [...current, option.label],
                            }
                          }
                          return { ...prev, [question.id]: [option.label] }
                        })
                      }
                    />{' '}
                    {option.label}
                  </label>
                )
              })}
            </div>
          )}
          {!question.options && (
            <textarea
              rows={2}
              style={{ width: '100%', fontSize: '13px', boxSizing: 'border-box' }}
              placeholder={t('Type your answer…')}
              value={custom[question.id] || ''}
              onChange={(e) => setCustom((prev) => ({ ...prev, [question.id]: e.target.value }))}
            />
          )}
        </div>
      ))}
      <div style={{ display: 'flex', gap: '8px' }}>
        <button
          type="button"
          style={{
            fontSize: '13px',
            padding: '5px 12px',
            borderRadius: '6px',
            border: 'none',
            background: amberButton,
            color: '#fff',
            cursor: 'pointer',
          }}
          onClick={submit}
        >
          {t('Submit')}
        </button>
        <button
          type="button"
          style={{
            fontSize: '13px',
            padding: '5px 12px',
            borderRadius: '6px',
            border: '1px solid var(--border, #ddd)',
            background: 'transparent',
            color: 'var(--foreground, inherit)',
            cursor: 'pointer',
          }}
          onClick={() => onCancelQuestion(decision)}
        >
          {t('Dismiss')}
        </button>
      </div>
    </div>
  )
}

DshDecisionCard.propTypes = {
  decision: PropTypes.object.isRequired,
  onRespond: PropTypes.func.isRequired,
  onCancelQuestion: PropTypes.func.isRequired,
}
