import { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { z } from 'zod';
import { AnswerFeedbackSchema, type AnswerFeedback } from '@devdocs/shared';
import { Dialog, ErrorNotice } from '../components/ui';
import { type Api } from '../lib/api';
import { useAction } from '../lib/requests';

const responseSchema = z.object({ feedback: AnswerFeedbackSchema });

export function Feedback({ api, organizationId, messageId, initial }: {
  api: Api; organizationId: string; messageId: string; initial: AnswerFeedback | undefined;
}) {
  const [saved, setSaved] = useState(initial);
  const [rating, setRating] = useState<AnswerFeedback['rating']>();
  const action = useAction();

  return <div className="feedback-actions actions" aria-label="Answer feedback">
    <button className="button small" aria-label="Helpful answer" aria-pressed={saved?.rating === 'helpful'} onClick={() => setRating('helpful')}>
      <ThumbsUp size={15} /> Helpful
    </button>
    <button className="button small" aria-label="Unhelpful answer" aria-pressed={saved?.rating === 'unhelpful'} onClick={() => setRating('unhelpful')}>
      <ThumbsDown size={15} /> Unhelpful
    </button>
    {saved && <span className="muted" role="status">Feedback saved</span>}
    {rating && <Dialog title={rating === 'helpful' ? 'Helpful answer' : 'Unhelpful answer'} close={() => setRating(undefined)} busy={action.pending}>
      <form className="form" onSubmit={(event) => {
        event.preventDefault();
        const note = String(new FormData(event.currentTarget).get('note') ?? '').trim();
        void action.run(async (signal) => responseSchema.parse(await api(`/messages/${messageId}/feedback`, {
          method: 'POST', body: { organizationId, rating, note }, signal,
        })).feedback, (feedback) => { setSaved(feedback); setRating(undefined); });
      }}>
        <label>Note (optional)<textarea rows={3} name="note" maxLength={500} defaultValue={saved?.note ?? ''} /></label>
        <ErrorNotice message={action.error} />
        <footer className="actions">
          <button className="button" type="button" disabled={action.pending} onClick={() => setRating(undefined)}>Cancel</button>
          <button className="button primary" disabled={action.pending}>{action.pending ? 'Saving…' : 'Save feedback'}</button>
        </footer>
      </form>
    </Dialog>}
  </div>;
}
