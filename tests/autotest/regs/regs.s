; Autorunner-style fixture: registers in, registers and memory out.
; t0 = a0 + a1, t1 = a0 & 0xF, total += a0 (word), flag = 1 (byte)
		add	t0, a0, a1
		andi	t1, a0, 0xF
		lw	t2, total
		add	t2, t2, a0
		sw	t2, total, t3
		li	t2, 1
		la	t3, flag
		sb	t2, [t3]
; DO NOT MODIFY ANYTHING BELOW THIS LINE!
		li	a7, 5
		ecall

total	defw	0
flag	defb	0
