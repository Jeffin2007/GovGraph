import * as React from 'react';
import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-[2px] text-xs font-medium tracking-tight transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#153B2F] focus-visible:ring-offset-1 disabled:pointer-events-none disabled:opacity-50 cursor-pointer',
  {
    variants: {
      variant: {
        default: 'bg-[#153B2F] text-[#FCFBF8] hover:bg-[#0E2920] border border-[#153B2F]',
        secondary: 'bg-[#EDEAE2] text-[#161615] border border-[#C2BCB0] hover:bg-[#E2DDD2]',
        outline: 'border border-[#C2BCB0] bg-[#FCFBF8] text-[#161615] hover:bg-[#EDEAE2]',
        teal: 'bg-[#1D5C4B] text-[#FCFBF8] hover:bg-[#153B2F] border border-[#1D5C4B]',
        destructive: 'bg-[#9E2A2B] text-[#FCFBF8] hover:bg-[#7D2021] border border-[#9E2A2B]',
        ghost: 'text-[#52504B] hover:bg-[#EDEAE2] hover:text-[#161615]',
        link: 'text-[#153B2F] underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 px-3 text-xs',
        lg: 'h-10 px-5',
        icon: 'h-9 w-9',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : 'button';
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export { Button, buttonVariants };
