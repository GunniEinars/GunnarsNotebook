import { useState, useEffect } from 'react';
import { useDebugStore, RequestRoute, RequestStatus } from '../../store/useDebugStore';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { X, RefreshCw, CheckCircle, AlertCircle, Clock, Terminal } from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface DebugPanelProps {
    className?: string;
}

export function DebugPanel({ className = '' }: DebugPanelProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [traceEvents, setTraceEvents] = useState<any[]>([]);
    const currentRequest = useDebugStore((state) => state.currentRequest);

    // Listen for custom toggle event from EnhancedChatPanel
    useEffect(() => {
        const handleToggle = () => setIsOpen(prev => !prev);
        window.addEventListener('toggle-debug-panel', handleToggle);
        return () => window.removeEventListener('toggle-debug-panel', handleToggle);
    }, []);

    // Dump trace from Rust backend (persists through renderer freeze)
    const dumpTrace = async () => {
        try {
            const events = await tauriAdapter.invoke<any[]>('trace_dump', { lastN: 50 });
            setTraceEvents(events || []);
        } catch (e) {
            console.warn('[DebugPanel] Failed to dump trace:', e);
        }
    };

    // Clear trace buffer in Rust
    const clearTrace = async () => {
        try {
            await tauriAdapter.invoke<any>('trace_clear');
            setTraceEvents([]);
        } catch (e) {
            console.warn('[DebugPanel] Failed to clear trace:', e);
        }
    };

    // Show nothing when closed - use the button in EnhancedChatPanel header to open
    if (!isOpen) {
        return null;
    }

    const getStatusIcon = (status: RequestStatus) => {
        switch (status) {
            case 'running': return <Clock className="h-3 w-3 animate-pulse" />;
            case 'completed': return <CheckCircle className="h-3 w-3 text-green-500" />;
            case 'failed': return <AlertCircle className="h-3 w-3 text-red-500" />;
            default: return <Clock className="h-3 w-3" />;
        }
    };

    const getRouteBadgeVariant = (route: RequestRoute | null): 'default' | 'secondary' | 'outline' => {
        switch (route) {
            case 'doc_analysis': return 'default';
            case 'source_grounded': return 'secondary';
            case 'plain_chat': return 'outline';
            default: return 'outline';
        }
    };

    const getExpectedResults = (route: RequestRoute | null): boolean => {
        return route === 'doc_analysis';
    };

    return (
        <div className={`fixed top-20 right-4 w-80 max-h-[60vh] bg-background border rounded-lg shadow-lg z-50 overflow-hidden flex flex-col ${className}`}>
            {/* Header */}
            <div className="flex items-center justify-between px-3 py-2 border-b bg-muted/50 shrink-0">
                <span className="text-xs font-semibold">Debug / QA</span>
                <div className="flex items-center gap-1">
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2"
                        onClick={() => useDebugStore.getState().clear()}
                    >
                        <RefreshCw className="h-3 w-3" />
                    </Button>
                    <Button
                        variant="ghost"
                        size="sm"
                        className="h-6 px-2"
                        onClick={() => setIsOpen(false)}
                    >
                        <X className="h-3 w-3" />
                    </Button>
                </div>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {/* Trace Dump - always visible, survives renderer freeze */}
                <div className="border-t pt-2">
                    <div className="flex items-center justify-between mb-1">
                        <div className="text-[10px] font-semibold flex items-center gap-1">
                            <Terminal className="h-3 w-3" />
                            Rust Trace:
                        </div>
                        <div className="flex gap-1">
                            <Button
                                variant="outline"
                                size="sm"
                                className="h-5 px-1.5 text-[9px]"
                                onClick={dumpTrace}
                            >
                                Dump
                            </Button>
                            <Button
                                variant="ghost"
                                size="sm"
                                className="h-5 px-1.5 text-[9px]"
                                onClick={clearTrace}
                            >
                                Clear
                            </Button>
                        </div>
                    </div>
                    <div className="bg-muted p-2 rounded max-h-32 overflow-y-auto font-mono text-[9px]">
                        {traceEvents.length > 0 ? (
                            traceEvents.slice().reverse().map((evt, idx) => (
                                <div key={idx} className="text-[8px]">
                                    <span className="text-muted-foreground">{evt.checkpoint}</span>
                                    <span className="text-amber-600"> +{evt.elapsed_ms}ms</span>
                                </div>
                            ))
                        ) : (
                            <span className="text-muted-foreground text-[8px]">
                                Click Dump to read Rust trace buffer
                            </span>
                        )}
                    </div>
                </div>

                {currentRequest ? (
                    <>
                        {/* Request ID */}
                        <div className="text-xs">
                            <span className="text-muted-foreground">ID: </span>
                            <code className="text-[10px] bg-muted px-1 rounded">{currentRequest.requestId || 'none'}</code>
                        </div>

                        {/* Route */}
                        <div className="flex items-center gap-2">
                            <span className="text-xs text-muted-foreground">Route:</span>
                            <Badge variant={getRouteBadgeVariant(currentRequest.route)} className="text-[10px]">
                                {currentRequest.route || 'none'}
                            </Badge>
                            {currentRequest.route && (
                                <span className="text-[10px] text-muted-foreground">
                                    → Results {getExpectedResults(currentRequest.route) ? 'yes' : 'no'}
                                </span>
                            )}
                        </div>

                        {/* Mode & Status */}
                        <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs text-muted-foreground">Mode:</span>
                            <Badge variant="outline" className="text-[10px]">
                                {currentRequest.mode || '-'}
                            </Badge>

                            <span className="text-xs text-muted-foreground">Status:</span>
                            <div className="flex items-center gap-1">
                                {getStatusIcon(currentRequest.status)}
                                <span className="text-[10px]">{currentRequest.status}</span>
                            </div>
                        </div>

                        {/* Progress */}
                        {currentRequest.progressLabel && (
                            <div className="text-[10px] bg-muted p-1.5 rounded">
                                <span className="text-muted-foreground">Stage: </span>
                                {currentRequest.progressLabel}
                            </div>
                        )}

                        {/* Retry */}
                        {currentRequest.retryOccurred && (
                            <div className="flex items-center gap-1 text-[10px] text-amber-600">
                                <RefreshCw className="h-3 w-3" />
                                Retry: {currentRequest.retryCount}x
                            </div>
                        )}

                        {/* Failure */}
                        {currentRequest.failureStage && (
                            <div className="text-[10px] bg-red-50 dark:bg-red-950 p-2 rounded border border-red-200 dark:border-red-800">
                                <div className="font-semibold text-red-600">Failed: {currentRequest.failureStage}</div>
                                <div className="text-red-500">{currentRequest.failureMessage}</div>
                            </div>
                        )}

                        {/* Selected Docs */}
                        <div className="text-[10px]">
                            <span className="text-muted-foreground">Docs: </span>
                            {currentRequest.selectedDocCount > 0 ? (
                                <span>{currentRequest.selectedDocCount} ({currentRequest.selectedDocTitles.slice(0, 2).join(', ')}...)</span>
                            ) : (
                                <span className="text-muted-foreground">none</span>
                            )}
                        </div>

                        {/* Results Created */}
                        <div className="flex items-center gap-1 text-[10px]">
                            <span className="text-muted-foreground">Results:</span>
                            {currentRequest.resultsCreated ? (
                                <span className="text-green-600 flex items-center gap-1">
                                    <CheckCircle className="h-3 w-3" />
                                    {currentRequest.resultsRequestId?.slice(0, 12)}...
                                </span>
                            ) : (
                                <span className="text-muted-foreground">not created</span>
                            )}
                        </div>

                        {/* Content Source */}
                        {currentRequest.contentSource && (
                            <div className="flex items-center gap-1 text-[10px]">
                                <span className="text-muted-foreground">Content:</span>
                                <span className={currentRequest.contentSource.includes('chunks') ? 'text-green-600' : 'text-amber-600'}>
                                    {currentRequest.contentSource}
                                </span>
                            </div>
                        )}

                        {/* Event Timeline */}
                        <div className="border-t pt-2">
                            <div className="text-[10px] font-semibold mb-1">Timeline:</div>
                            <div className="space-y-1 max-h-32 overflow-y-auto">
                                {currentRequest.events.map((evt, idx) => (
                                    <div key={evt.id} className="text-[9px] flex items-start gap-1">
                                        <span className="text-muted-foreground">{idx + 1}.</span>
                                        <span className="font-mono">{evt.label}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </>
                ) : (
                    <div className="text-xs text-muted-foreground text-center py-4">
                        No active request. Send a message to see debug info.
                    </div>
                )}
            </div>
        </div>
    );
}


