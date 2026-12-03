import { useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'react-toastify';
import type { ElementInfo } from './Inspector';

export function usePreviewInspector(
  iframeRef: RefObject<HTMLIFrameElement | null>,
  selectedElement: ElementInfo | null | undefined,
  setSelectedElement: ((element: ElementInfo | null) => void) | undefined,
) {
  const [isInspectorMode, setIsInspectorMode] = useState(false);
  const [selectedInspectorElement, setSelectedInspectorElement] = useState<ElementInfo | null>(null);
  const [inspectorEdits, setInspectorEdits] = useState<Record<string, string>>({});
  const [inspectorUndoStack, setInspectorUndoStack] = useState<Array<{ property: string; value: string }>>([]);
  const inspectorOriginalRef = useRef<{ styles: Record<string, string>; textContent: string } | null>(null);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (!iframeRef.current?.contentWindow || event.source !== iframeRef.current.contentWindow) {
        return;
      }

      if (event.data.type === 'INSPECTOR_READY') {
        if (iframeRef.current?.contentWindow) {
          iframeRef.current.contentWindow.postMessage(
            {
              type: 'INSPECTOR_ACTIVATE',
              active: isInspectorMode,
            },
            '*',
          );
        }
      } else if (event.data.type === 'INSPECTOR_CLICK') {
        const element = event.data.elementInfo;
        inspectorOriginalRef.current = { styles: { ...element.styles }, textContent: element.textContent };
        setSelectedInspectorElement({ ...element, visualEdits: [] });
        setInspectorEdits({});
        setInspectorUndoStack([]);
        setSelectedElement?.({ ...element, visualEdits: [] });
      } else if (event.data.type === 'INSPECTOR_PENDING_CHANGES') {
        toast.info('Send the current visual edits or reset them before selecting another element.');
      }
    };

    window.addEventListener('message', handleMessage);

    return () => window.removeEventListener('message', handleMessage);
  }, [iframeRef, isInspectorMode, setSelectedElement]);

  useEffect(() => {
    if (selectedElement !== null || !selectedInspectorElement) {
      return;
    }

    iframeRef.current?.contentWindow?.postMessage({ type: 'INSPECTOR_DESELECT' }, '*');
    setSelectedInspectorElement(null);
    setInspectorEdits({});
    setInspectorUndoStack([]);
    inspectorOriginalRef.current = null;
  }, [iframeRef, selectedElement, selectedInspectorElement]);

  const sendInspectorEdit = (message: Record<string, string>) => {
    iframeRef.current?.contentWindow?.postMessage(message, '*');
  };

  const getOriginalValue = (property: string) =>
    property === 'textContent'
      ? (inspectorOriginalRef.current?.textContent ?? '')
      : (inspectorOriginalRef.current?.styles[property] ?? '');

  const publishInspectorEdit = (
    element: ElementInfo,
    edits: Record<string, string>,
    property: string,
    value: string,
    originalValue: string,
  ) => {
    const nextEdits = { ...edits };

    if (value === originalValue) {
      delete nextEdits[property];
    } else {
      nextEdits[property] = value;
    }

    setInspectorEdits(nextEdits);

    const visualEdits = Object.entries(nextEdits).map(([property, value]) => ({ property, value }));

    const patch =
      property === 'textContent' ? { textContent: value } : { styles: { ...element.styles, [property]: value } };

    setSelectedInspectorElement((current) => (current ? { ...current, ...patch, visualEdits } : current));
    setSelectedElement?.({ ...element, ...patch, visualEdits });
  };

  const updateInspectorEdit = (property: string, value: string) => {
    if (!selectedInspectorElement) {
      return;
    }

    const originalValue = getOriginalValue(property);
    const currentValue = inspectorEdits[property] ?? originalValue;

    if (value === originalValue) {
      setInspectorUndoStack((stack) => stack.filter((edit) => edit.property !== property));
    } else {
      setInspectorUndoStack((stack) => [...stack, { property, value: currentValue }]);
    }

    if (property === 'textContent') {
      sendInspectorEdit({ type: 'INSPECTOR_EDIT_TEXT', value, originalText: originalValue });
    } else {
      sendInspectorEdit({ type: 'INSPECTOR_EDIT_STYLE', property, value, originalComputedValue: originalValue });
    }

    publishInspectorEdit(selectedInspectorElement, inspectorEdits, property, value, originalValue);
  };

  const undoInspectorEdit = () => {
    const lastEdit = inspectorUndoStack[inspectorUndoStack.length - 1];

    if (!lastEdit || !selectedInspectorElement) {
      return;
    }

    sendInspectorEdit({ type: 'INSPECTOR_UNDO' });
    setInspectorUndoStack((stack) => stack.slice(0, -1));

    const { property, value } = lastEdit;
    publishInspectorEdit(selectedInspectorElement, inspectorEdits, property, value, getOriginalValue(property));
  };

  const resetInspectorEdits = () => {
    if (!selectedInspectorElement || !inspectorOriginalRef.current) {
      return;
    }

    sendInspectorEdit({ type: 'INSPECTOR_RESET' });
    setInspectorEdits({});
    setInspectorUndoStack([]);

    const resetElement = {
      ...selectedInspectorElement,
      styles: inspectorOriginalRef.current.styles,
      textContent: inspectorOriginalRef.current.textContent,
      visualEdits: [],
    };
    setSelectedInspectorElement(resetElement);
    setSelectedElement?.(resetElement);
  };

  const closeInspectorPanel = () => {
    sendInspectorEdit({ type: 'INSPECTOR_DESELECT' });
    setSelectedInspectorElement(null);
    setSelectedElement?.(null);
    setInspectorEdits({});
    setInspectorUndoStack([]);
    inspectorOriginalRef.current = null;
  };

  const toggleInspectorMode = () => {
    const newInspectorMode = !isInspectorMode;
    setIsInspectorMode(newInspectorMode);

    if (iframeRef.current?.contentWindow) {
      iframeRef.current.contentWindow.postMessage(
        {
          type: 'INSPECTOR_ACTIVATE',
          active: newInspectorMode,
        },
        '*',
      );
    }
  };

  return {
    isInspectorMode,
    selectedInspectorElement,
    canUndoInspectorEdit: inspectorUndoStack.length > 0,
    updateInspectorEdit,
    undoInspectorEdit,
    resetInspectorEdits,
    closeInspectorPanel,
    toggleInspectorMode,
  };
}
