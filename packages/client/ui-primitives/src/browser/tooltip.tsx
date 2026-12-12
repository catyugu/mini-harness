import { cloneElement, useCallback, useEffect, useRef, useState } from 'react';
import type { FocusEventHandler, MouseEventHandler, PointerEventHandler, ReactElement, Ref } from 'react';
import { placeTooltip, type TooltipSide } from './tooltip-placement.ts';
import css from './tooltip.module.css';

interface AnchorProps {
  ref?: Ref<HTMLElement>;
  onPointerEnter?: PointerEventHandler;
  onPointerLeave?: PointerEventHandler;
  onPointerDown?: PointerEventHandler;
  onClick?: MouseEventHandler;
  onFocus?: FocusEventHandler;
  onBlur?: FocusEventHandler;
}

/** Preserve the action's element and ref; measure and fit only while its tooltip is visible. */
export function Tooltip({
  label,
  side = 'right',
  disabled = false,
  children,
}: {
  label: string;
  side?: TooltipSide;
  disabled?: boolean;
  children: ReactElement<AnchorProps>;
}) {
  const anchor = useRef<HTMLElement | null>(null);
  const bubble = useRef<HTMLSpanElement | null>(null);
  const [position, setPosition] = useState<DOMRect | null>(null);
  const hovering = useRef(false);
  const childRef = children.props.ref;
  const mergedRef = useCallback(
    (element: HTMLElement | null) => {
      anchor.current = element;
      if (typeof childRef === 'function') childRef(element);
      else if (childRef) childRef.current = element;
    },
    [childRef],
  );
  const visible = position !== null && !disabled;

  useEffect(() => {
    const element = bubble.current;
    if (position === null || !visible || element === null) return;
    let size: ResizeObserverSize | undefined;
    let anchorRect = position;
    const fit = () => {
      if (size === undefined) return;
      const placement = placeTooltip({
        anchor: anchorRect,
        width: size.inlineSize,
        height: size.blockSize,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        side,
        align: 'center',
        gap: 8,
      });
      const horizontal = placement.side === 'right' || placement.side === 'left';
      let offsetX = 0;
      let offsetY = 0;
      if (horizontal) offsetY = placement.height / 2;
      else {
        offsetX = placement.width / 2;
        if (placement.side === 'top') offsetY = placement.height;
      }
      element.style.left = `${placement.left + offsetX}px`;
      element.style.top = `${placement.top + offsetY}px`;
      element.dataset.side = placement.side;
      element.style.visibility = 'visible';
    };
    const onResize = () => {
      if (anchor.current) anchorRect = anchor.current.getBoundingClientRect();
      fit();
    };
    const observer = new ResizeObserver((entries) => {
      size = entries[0]?.borderBoxSize[0];
      fit();
    });
    observer.observe(element, { box: 'border-box' });
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [position, side, visible]);
  useEffect(() => {
    if (!disabled) return;
    hovering.current = false;
    setPosition(null);
  }, [disabled]);

  const show = () => {
    if (!disabled && anchor.current) setPosition(anchor.current.getBoundingClientRect());
  };
  return (
    <>
      {cloneElement(children, {
        ref: mergedRef,
        onPointerEnter: (event) => {
          children.props.onPointerEnter?.(event);
          if (event.pointerType === 'touch') return;
          if (event.pointerType === 'mouse' && !window.matchMedia('(any-hover: hover)').matches) return;
          hovering.current = true;
          show();
        },
        onPointerLeave: (event) => {
          children.props.onPointerLeave?.(event);
          hovering.current = false;
          setPosition(null);
        },
        onPointerDown: (event) => {
          children.props.onPointerDown?.(event);
          if (event.pointerType !== 'touch') return;
          hovering.current = false;
          setPosition(null);
        },
        onClick: (event) => {
          children.props.onClick?.(event);
          setPosition(null);
        },
        onFocus: (event) => {
          children.props.onFocus?.(event);
          if (!event.currentTarget.matches(':focus-visible')) return;
          show();
        },
        onBlur: (event) => {
          children.props.onBlur?.(event);
          if (!hovering.current) setPosition(null);
        },
      })}
      {visible && (
        <span
          ref={bubble}
          className={css.bubble}
          data-side={side}
          style={{ left: position.left, top: position.top, visibility: 'hidden' }}
          role="tooltip"
        >
          {label}
        </span>
      )}
    </>
  );
}
