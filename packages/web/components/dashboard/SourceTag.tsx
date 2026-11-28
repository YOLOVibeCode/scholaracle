import { sourceDisplayName } from '@scholaracle/contracts';
import { Badge } from '@/components/ui/badge';

export interface SourceTagProps {
  /** Display names or raw provider ids. Empty list renders nothing. */
  readonly sources?: readonly string[] | null;
  /** Raw provider id when `sources` is not set. */
  readonly provider?: string | null;
}

function labelsOf(props: SourceTagProps): readonly string[] {
  if (props.sources && props.sources.length > 0) {
    return props.sources;
  }
  if (props.provider && props.provider.trim()) {
    return [sourceDisplayName(props.provider)];
  }
  return [];
}

/** Small tag showing which portal a grade, assignment, or event came from. */
export function SourceTag({ sources, provider }: SourceTagProps) {
  const labels = labelsOf({ sources, provider });
  if (labels.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1" data-testid="source-tags">
      {labels.map((label) => (
        <Badge
          key={label}
          variant="outline"
          className="text-[10px] font-normal"
          data-testid={`source-tag-${label}`}
        >
          {label}
        </Badge>
      ))}
    </span>
  );
}
