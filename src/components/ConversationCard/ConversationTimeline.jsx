import PropTypes from 'prop-types'
import { ArrowDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import ConversationItem from '../ConversationItem'

const STATUS_BANNER_STYLE = {
  margin: '4px 15px 0',
  padding: '6px 10px',
  borderRadius: '8px',
  fontSize: '12px',
  lineHeight: '1.45',
  background: 'var(--secondary, #f6f8fb)',
  border: '1px solid var(--border, #d7e0ea)',
  color: 'var(--muted-foreground, #5b6470)',
}

export function ConversationTimeline({
  bodyRef,
  conversationItemData,
  sessionAiName,
  isReady,
  retryFn,
  renderAnswer,
  transformDisplayAnswer,
  notClampSize,
  draggable,
  windowHeight,
  showJumpToBottom,
  onScroll,
  onWheel,
  onJumpToBottom,
}) {
  const { t } = useTranslation()

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        flexGrow: notClampSize || draggable ? 1 : 0,
        minHeight: 0,
      }}
    >
      <div
        ref={bodyRef}
        onScroll={onScroll}
        onWheel={onWheel}
        className="markdown-body"
        style={
          notClampSize || draggable
            ? { flexGrow: 1, overflow: 'auto' }
            : {
                maxHeight: windowHeight * 0.55 + 'px',
                resize: 'vertical',
                overflow: 'auto',
              }
        }
      >
        {conversationItemData.map(
          (data, idx) =>
            renderAnswer?.(data, idx) || (
              <div key={idx}>
                {data.type === 'answer' && data.outcome && data.outcome !== 'completed' && (
                  <p role="status" style={{ ...STATUS_BANNER_STYLE, margin: '6px 14px 4px' }}>
                    {t(
                      data.outcome === 'stopped'
                        ? 'Stopped waiting. Cancellation was requested; the remote task may still be running. This is partial content.'
                        : 'This response is incomplete. Run again explicitly before applying a result.',
                    )}
                  </p>
                )}
                <ConversationItem
                  content={
                    data.type === 'answer' && typeof transformDisplayAnswer === 'function'
                      ? transformDisplayAnswer(data.content)
                      : data.content
                  }
                  type={data.type}
                  descName={data.type === 'answer' && sessionAiName}
                  onRetry={idx === conversationItemData.length - 1 ? retryFn : null}
                  isStreaming={
                    !isReady &&
                    idx === conversationItemData.length - 1 &&
                    data.type === 'answer' &&
                    !data.done
                  }
                />
              </div>
            ),
        )}
      </div>
      {showJumpToBottom && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: '10px',
            transform: 'translateX(-50%)',
            pointerEvents: 'none',
            zIndex: 4,
          }}
        >
          <button
            type="button"
            onClick={onJumpToBottom}
            style={{
              pointerEvents: 'auto',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              padding: '4px 10px',
              borderRadius: '999px',
              border: '1px solid var(--border, #d7e0ea)',
              background: 'var(--card, #ffffff)',
              color: 'var(--foreground, #1c2024)',
              boxShadow: '0 4px 12px rgba(15, 23, 42, 0.14)',
              fontSize: '11.5px',
              cursor: 'pointer',
            }}
          >
            <ArrowDown size={12} />
            {t('Jump to bottom')}
          </button>
        </div>
      )}
    </div>
  )
}

ConversationTimeline.propTypes = {
  bodyRef: PropTypes.shape({ current: PropTypes.any }).isRequired,
  conversationItemData: PropTypes.array.isRequired,
  sessionAiName: PropTypes.string,
  isReady: PropTypes.bool,
  retryFn: PropTypes.func,
  renderAnswer: PropTypes.func,
  transformDisplayAnswer: PropTypes.func,
  notClampSize: PropTypes.bool,
  draggable: PropTypes.bool,
  windowHeight: PropTypes.number.isRequired,
  showJumpToBottom: PropTypes.bool,
  onScroll: PropTypes.func.isRequired,
  onWheel: PropTypes.func.isRequired,
  onJumpToBottom: PropTypes.func.isRequired,
}
