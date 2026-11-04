/**
 * Deterministic Skill entry point — ATLAS_EVOLUTION_PLAN.md Delivery 3, Part 2.
 *
 * The local 4B does not reliably SELECT a Skill conversationally (Gate B:
 * 0/16), so the application itself chooses the Skill here and invokes it
 * through the SAME `runSkill()` executor interactive chat and Routines use.
 * No model tool-selection turn happens first — project identity is the project
 * on screen, passed down as a trusted id.
 *
 * The action list is DERIVED from the Skill registry, never retyped: a new
 * project-scoped Skill appears here the day it is registered, and removing one
 * removes its action. This is an invocation affordance, not a Skill product
 * surface — there is deliberately no manager, editor or version UI.
 */

import React from 'react';
import { useTranslation } from 'react-i18next';
import { ListChecks, Loader2 } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '../ui/card';
import { Button } from '../ui/button';
import { runSkill, listSkills, PROJECT_PULSE_SKILL_ID } from '../../lib/skills';
import { renderSkillResult } from '../../lib/autonomousAgent/intentRunner';
import { useAtlasProactiveStore } from '../../store/useAtlasProactiveStore';
import { agentController } from '../../lib/agentController';

interface AtlasReviewsProps {
  projectId: string;
}

interface ReviewOutcome {
  skillId: string;
  ok: boolean;
  text: string;
}

export const AtlasReviews: React.FC<AtlasReviewsProps> = ({ projectId }) => {
  const { t } = useTranslation(['project', 'common']);
  const [running, setRunning] = React.useState<string | null>(null);
  const [outcome, setOutcome] = React.useState<ReviewOutcome | null>(null);

  // Derived from the ONE registry. `scope === 'project'` is the contract that
  // this surface can satisfy — it always has the project on screen.
  //
  // Project Pulse is the one exception, and the only one: it has its OWN surface
  // (`ProjectPulseCard`), which renders the structured review with its sections,
  // counts and "open this record" actions rather than a block of text. Listing it
  // here as well would put two identical "Project Pulse" buttons on the same tab.
  const actions = listSkills().filter((s) => s.scope === 'project' && s.id !== PROJECT_PULSE_SKILL_ID);

  if (actions.length === 0) return null;

  const invoke = async (skillId: string) => {
    setRunning(skillId);
    setOutcome(null);
    try {
      // The same executor as chat and Routines. Input is `{}` so each Skill's
      // own schema defaults apply — the UI does not invent parameters.
      const result = await runSkill(skillId, {}, {
        projectId,
        source: 'interactive',
        surface: 'interactive',
      });

      if (result.ok) {
        const rendered = renderSkillResult(result);
        setOutcome({ skillId, ok: true, text: rendered.text });
        // Surface it through the existing Atlas messaging pipe so a review the
        // user asked for lands in the chat as Atlas output (live + persisted),
        // exactly like the loop's own narration — not a toast that vanishes.
        useAtlasProactiveStore.getState().appendLive({
          content: rendered.text,
          timestamp: Date.now(),
          metadata: { source: 'atlas-review', skillId },
        });
        void agentController.recordAssistantNotice(rendered.text, {
          projectId,
          metadata: { source: 'atlas-review', skillId },
        });
      } else {
        // Truthful failure. Never a success-shaped message for a Skill that did
        // not produce a validated result.
        setOutcome({
          skillId,
          ok: false,
          text: `${t('project:atlasReviewFailed')} ${result.detail || result.error}`,
        });
      }
    } catch (e) {
      setOutcome({ skillId, ok: false, text: `${t('project:atlasReviewFailed')} ${String(e)}` });
    } finally {
      setRunning(null);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <ListChecks className="h-4 w-4 text-primary" />
          {t('project:atlasReviewsTitle')}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-xs text-muted-foreground">{t('project:atlasReviewsHint')}</p>

        <div className="flex flex-wrap gap-2">
          {actions.map((skill) => (
            <Button
              key={skill.id}
              variant="outline"
              size="sm"
              disabled={running !== null}
              onClick={() => void invoke(skill.id)}
              title={skill.description}
            >
              {running === skill.id ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <ListChecks className="h-3.5 w-3.5 mr-1.5" />
              )}
              {skill.name}
            </Button>
          ))}
        </div>

        {running !== null && (
          <p className="text-xs text-muted-foreground">{t('project:atlasReviewRunning')}</p>
        )}

        {outcome && (
          <div
            className={
              outcome.ok
                ? 'rounded-lg border bg-muted/40 px-3 py-2 text-xs whitespace-pre-wrap'
                : 'rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs whitespace-pre-wrap text-destructive'
            }
          >
            {outcome.text}
          </div>
        )}
      </CardContent>
    </Card>
  );
};
