; Autorunner-style fixture: a function the harness calls (target_fnct).
; clear: zero every 1 in the byte array buf (length len), count them in a0.
		ORG	0x1000
clear		la	t0, buf
		lbu	t1, len
		li	a0, 0
loop		beqz	t1, done
		lbu	t2, [t0]
		li	t3, 1
		bne	t2, t3, next
		sb	zero, [t0]
		addi	a0, a0, 1
next		addi	t0, t0, 1
		addi	t1, t1, -1
		j	loop
done		ret

len		defb	0
buf		defs	16
