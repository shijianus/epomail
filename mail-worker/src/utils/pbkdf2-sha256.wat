;; Lossless WAT rendering of the existing production module at
;; 45e75d6974fa2a18b64f87a3e355ee4d3f733a89. Algorithm unchanged.
(module
  (type (;0;) (func (param i32 i32 i32)))
  (type (;1;) (func (param i32)))
  (func (;0;) (type 0) (param i32 i32 i32)
    (local i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32 i32)
    local.get 1
    i32.load
    local.set 3
    local.get 1
    i32.load offset=4
    local.set 4
    local.get 1
    i32.load offset=8
    local.set 5
    local.get 1
    i32.load offset=12
    local.set 6
    local.get 1
    i32.load offset=16
    local.set 7
    local.get 1
    i32.load offset=20
    local.set 8
    local.get 1
    i32.load offset=24
    local.set 9
    local.get 1
    i32.load offset=28
    local.set 10
    i32.const -2147483648
    local.set 11
    i32.const 0
    local.set 12
    i32.const 0
    local.set 13
    i32.const 0
    local.set 14
    i32.const 0
    local.set 15
    i32.const 0
    local.set 16
    i32.const 0
    local.set 17
    i32.const 768
    local.set 18
    local.get 0
    i32.load
    local.set 19
    local.get 0
    i32.load offset=4
    local.set 20
    local.get 0
    i32.load offset=8
    local.set 21
    local.get 0
    i32.load offset=12
    local.set 22
    local.get 0
    i32.load offset=16
    local.set 23
    local.get 0
    i32.load offset=20
    local.set 24
    local.get 0
    i32.load offset=24
    local.set 25
    local.get 0
    i32.load offset=28
    local.set 26
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1116352408
    i32.add
    local.get 3
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1899447441
    i32.add
    local.get 4
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1245643825
    i32.add
    local.get 5
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -373957723
    i32.add
    local.get 6
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 961987163
    i32.add
    local.get 7
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1508970993
    i32.add
    local.get 8
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1841331548
    i32.add
    local.get 9
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1424204075
    i32.add
    local.get 10
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -670586216
    i32.add
    local.get 11
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 310598401
    i32.add
    local.get 12
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 607225278
    i32.add
    local.get 13
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1426881987
    i32.add
    local.get 14
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1925078388
    i32.add
    local.get 15
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -2132889090
    i32.add
    local.get 16
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1680079193
    i32.add
    local.get 17
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1046744716
    i32.add
    local.get 18
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 3
    local.get 4
    i32.const 7
    i32.rotr
    local.get 4
    i32.const 18
    i32.rotr
    i32.xor
    local.get 4
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 12
    i32.add
    local.get 17
    i32.const 17
    i32.rotr
    local.get 17
    i32.const 19
    i32.rotr
    i32.xor
    local.get 17
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 3
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -459576895
    i32.add
    local.get 3
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 4
    local.get 5
    i32.const 7
    i32.rotr
    local.get 5
    i32.const 18
    i32.rotr
    i32.xor
    local.get 5
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 13
    i32.add
    local.get 18
    i32.const 17
    i32.rotr
    local.get 18
    i32.const 19
    i32.rotr
    i32.xor
    local.get 18
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 4
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -272742522
    i32.add
    local.get 4
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 5
    local.get 6
    i32.const 7
    i32.rotr
    local.get 6
    i32.const 18
    i32.rotr
    i32.xor
    local.get 6
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 14
    i32.add
    local.get 3
    i32.const 17
    i32.rotr
    local.get 3
    i32.const 19
    i32.rotr
    i32.xor
    local.get 3
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 5
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 264347078
    i32.add
    local.get 5
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 6
    local.get 7
    i32.const 7
    i32.rotr
    local.get 7
    i32.const 18
    i32.rotr
    i32.xor
    local.get 7
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 15
    i32.add
    local.get 4
    i32.const 17
    i32.rotr
    local.get 4
    i32.const 19
    i32.rotr
    i32.xor
    local.get 4
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 6
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 604807628
    i32.add
    local.get 6
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 7
    local.get 8
    i32.const 7
    i32.rotr
    local.get 8
    i32.const 18
    i32.rotr
    i32.xor
    local.get 8
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 16
    i32.add
    local.get 5
    i32.const 17
    i32.rotr
    local.get 5
    i32.const 19
    i32.rotr
    i32.xor
    local.get 5
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 7
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 770255983
    i32.add
    local.get 7
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 8
    local.get 9
    i32.const 7
    i32.rotr
    local.get 9
    i32.const 18
    i32.rotr
    i32.xor
    local.get 9
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 17
    i32.add
    local.get 6
    i32.const 17
    i32.rotr
    local.get 6
    i32.const 19
    i32.rotr
    i32.xor
    local.get 6
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 8
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1249150122
    i32.add
    local.get 8
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 9
    local.get 10
    i32.const 7
    i32.rotr
    local.get 10
    i32.const 18
    i32.rotr
    i32.xor
    local.get 10
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 18
    i32.add
    local.get 7
    i32.const 17
    i32.rotr
    local.get 7
    i32.const 19
    i32.rotr
    i32.xor
    local.get 7
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 9
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1555081692
    i32.add
    local.get 9
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 10
    local.get 11
    i32.const 7
    i32.rotr
    local.get 11
    i32.const 18
    i32.rotr
    i32.xor
    local.get 11
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 3
    i32.add
    local.get 8
    i32.const 17
    i32.rotr
    local.get 8
    i32.const 19
    i32.rotr
    i32.xor
    local.get 8
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 10
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1996064986
    i32.add
    local.get 10
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 11
    local.get 12
    i32.const 7
    i32.rotr
    local.get 12
    i32.const 18
    i32.rotr
    i32.xor
    local.get 12
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 4
    i32.add
    local.get 9
    i32.const 17
    i32.rotr
    local.get 9
    i32.const 19
    i32.rotr
    i32.xor
    local.get 9
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 11
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1740746414
    i32.add
    local.get 11
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 12
    local.get 13
    i32.const 7
    i32.rotr
    local.get 13
    i32.const 18
    i32.rotr
    i32.xor
    local.get 13
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 5
    i32.add
    local.get 10
    i32.const 17
    i32.rotr
    local.get 10
    i32.const 19
    i32.rotr
    i32.xor
    local.get 10
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 12
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1473132947
    i32.add
    local.get 12
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 13
    local.get 14
    i32.const 7
    i32.rotr
    local.get 14
    i32.const 18
    i32.rotr
    i32.xor
    local.get 14
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 6
    i32.add
    local.get 11
    i32.const 17
    i32.rotr
    local.get 11
    i32.const 19
    i32.rotr
    i32.xor
    local.get 11
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 13
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1341970488
    i32.add
    local.get 13
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 14
    local.get 15
    i32.const 7
    i32.rotr
    local.get 15
    i32.const 18
    i32.rotr
    i32.xor
    local.get 15
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 7
    i32.add
    local.get 12
    i32.const 17
    i32.rotr
    local.get 12
    i32.const 19
    i32.rotr
    i32.xor
    local.get 12
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 14
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1084653625
    i32.add
    local.get 14
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 15
    local.get 16
    i32.const 7
    i32.rotr
    local.get 16
    i32.const 18
    i32.rotr
    i32.xor
    local.get 16
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 8
    i32.add
    local.get 13
    i32.const 17
    i32.rotr
    local.get 13
    i32.const 19
    i32.rotr
    i32.xor
    local.get 13
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 15
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -958395405
    i32.add
    local.get 15
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 16
    local.get 17
    i32.const 7
    i32.rotr
    local.get 17
    i32.const 18
    i32.rotr
    i32.xor
    local.get 17
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 9
    i32.add
    local.get 14
    i32.const 17
    i32.rotr
    local.get 14
    i32.const 19
    i32.rotr
    i32.xor
    local.get 14
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 16
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -710438585
    i32.add
    local.get 16
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 17
    local.get 18
    i32.const 7
    i32.rotr
    local.get 18
    i32.const 18
    i32.rotr
    i32.xor
    local.get 18
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 10
    i32.add
    local.get 15
    i32.const 17
    i32.rotr
    local.get 15
    i32.const 19
    i32.rotr
    i32.xor
    local.get 15
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 17
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 113926993
    i32.add
    local.get 17
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 18
    local.get 3
    i32.const 7
    i32.rotr
    local.get 3
    i32.const 18
    i32.rotr
    i32.xor
    local.get 3
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 11
    i32.add
    local.get 16
    i32.const 17
    i32.rotr
    local.get 16
    i32.const 19
    i32.rotr
    i32.xor
    local.get 16
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 18
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 338241895
    i32.add
    local.get 18
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 3
    local.get 4
    i32.const 7
    i32.rotr
    local.get 4
    i32.const 18
    i32.rotr
    i32.xor
    local.get 4
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 12
    i32.add
    local.get 17
    i32.const 17
    i32.rotr
    local.get 17
    i32.const 19
    i32.rotr
    i32.xor
    local.get 17
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 3
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 666307205
    i32.add
    local.get 3
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 4
    local.get 5
    i32.const 7
    i32.rotr
    local.get 5
    i32.const 18
    i32.rotr
    i32.xor
    local.get 5
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 13
    i32.add
    local.get 18
    i32.const 17
    i32.rotr
    local.get 18
    i32.const 19
    i32.rotr
    i32.xor
    local.get 18
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 4
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 773529912
    i32.add
    local.get 4
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 5
    local.get 6
    i32.const 7
    i32.rotr
    local.get 6
    i32.const 18
    i32.rotr
    i32.xor
    local.get 6
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 14
    i32.add
    local.get 3
    i32.const 17
    i32.rotr
    local.get 3
    i32.const 19
    i32.rotr
    i32.xor
    local.get 3
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 5
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1294757372
    i32.add
    local.get 5
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 6
    local.get 7
    i32.const 7
    i32.rotr
    local.get 7
    i32.const 18
    i32.rotr
    i32.xor
    local.get 7
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 15
    i32.add
    local.get 4
    i32.const 17
    i32.rotr
    local.get 4
    i32.const 19
    i32.rotr
    i32.xor
    local.get 4
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 6
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1396182291
    i32.add
    local.get 6
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 7
    local.get 8
    i32.const 7
    i32.rotr
    local.get 8
    i32.const 18
    i32.rotr
    i32.xor
    local.get 8
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 16
    i32.add
    local.get 5
    i32.const 17
    i32.rotr
    local.get 5
    i32.const 19
    i32.rotr
    i32.xor
    local.get 5
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 7
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1695183700
    i32.add
    local.get 7
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 8
    local.get 9
    i32.const 7
    i32.rotr
    local.get 9
    i32.const 18
    i32.rotr
    i32.xor
    local.get 9
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 17
    i32.add
    local.get 6
    i32.const 17
    i32.rotr
    local.get 6
    i32.const 19
    i32.rotr
    i32.xor
    local.get 6
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 8
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1986661051
    i32.add
    local.get 8
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 9
    local.get 10
    i32.const 7
    i32.rotr
    local.get 10
    i32.const 18
    i32.rotr
    i32.xor
    local.get 10
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 18
    i32.add
    local.get 7
    i32.const 17
    i32.rotr
    local.get 7
    i32.const 19
    i32.rotr
    i32.xor
    local.get 7
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 9
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -2117940946
    i32.add
    local.get 9
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 10
    local.get 11
    i32.const 7
    i32.rotr
    local.get 11
    i32.const 18
    i32.rotr
    i32.xor
    local.get 11
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 3
    i32.add
    local.get 8
    i32.const 17
    i32.rotr
    local.get 8
    i32.const 19
    i32.rotr
    i32.xor
    local.get 8
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 10
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1838011259
    i32.add
    local.get 10
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 11
    local.get 12
    i32.const 7
    i32.rotr
    local.get 12
    i32.const 18
    i32.rotr
    i32.xor
    local.get 12
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 4
    i32.add
    local.get 9
    i32.const 17
    i32.rotr
    local.get 9
    i32.const 19
    i32.rotr
    i32.xor
    local.get 9
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 11
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1564481375
    i32.add
    local.get 11
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 12
    local.get 13
    i32.const 7
    i32.rotr
    local.get 13
    i32.const 18
    i32.rotr
    i32.xor
    local.get 13
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 5
    i32.add
    local.get 10
    i32.const 17
    i32.rotr
    local.get 10
    i32.const 19
    i32.rotr
    i32.xor
    local.get 10
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 12
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1474664885
    i32.add
    local.get 12
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 13
    local.get 14
    i32.const 7
    i32.rotr
    local.get 14
    i32.const 18
    i32.rotr
    i32.xor
    local.get 14
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 6
    i32.add
    local.get 11
    i32.const 17
    i32.rotr
    local.get 11
    i32.const 19
    i32.rotr
    i32.xor
    local.get 11
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 13
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1035236496
    i32.add
    local.get 13
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 14
    local.get 15
    i32.const 7
    i32.rotr
    local.get 15
    i32.const 18
    i32.rotr
    i32.xor
    local.get 15
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 7
    i32.add
    local.get 12
    i32.const 17
    i32.rotr
    local.get 12
    i32.const 19
    i32.rotr
    i32.xor
    local.get 12
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 14
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -949202525
    i32.add
    local.get 14
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 15
    local.get 16
    i32.const 7
    i32.rotr
    local.get 16
    i32.const 18
    i32.rotr
    i32.xor
    local.get 16
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 8
    i32.add
    local.get 13
    i32.const 17
    i32.rotr
    local.get 13
    i32.const 19
    i32.rotr
    i32.xor
    local.get 13
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 15
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -778901479
    i32.add
    local.get 15
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 16
    local.get 17
    i32.const 7
    i32.rotr
    local.get 17
    i32.const 18
    i32.rotr
    i32.xor
    local.get 17
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 9
    i32.add
    local.get 14
    i32.const 17
    i32.rotr
    local.get 14
    i32.const 19
    i32.rotr
    i32.xor
    local.get 14
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 16
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -694614492
    i32.add
    local.get 16
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 17
    local.get 18
    i32.const 7
    i32.rotr
    local.get 18
    i32.const 18
    i32.rotr
    i32.xor
    local.get 18
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 10
    i32.add
    local.get 15
    i32.const 17
    i32.rotr
    local.get 15
    i32.const 19
    i32.rotr
    i32.xor
    local.get 15
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 17
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -200395387
    i32.add
    local.get 17
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 18
    local.get 3
    i32.const 7
    i32.rotr
    local.get 3
    i32.const 18
    i32.rotr
    i32.xor
    local.get 3
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 11
    i32.add
    local.get 16
    i32.const 17
    i32.rotr
    local.get 16
    i32.const 19
    i32.rotr
    i32.xor
    local.get 16
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 18
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 275423344
    i32.add
    local.get 18
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 3
    local.get 4
    i32.const 7
    i32.rotr
    local.get 4
    i32.const 18
    i32.rotr
    i32.xor
    local.get 4
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 12
    i32.add
    local.get 17
    i32.const 17
    i32.rotr
    local.get 17
    i32.const 19
    i32.rotr
    i32.xor
    local.get 17
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 3
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 430227734
    i32.add
    local.get 3
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 4
    local.get 5
    i32.const 7
    i32.rotr
    local.get 5
    i32.const 18
    i32.rotr
    i32.xor
    local.get 5
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 13
    i32.add
    local.get 18
    i32.const 17
    i32.rotr
    local.get 18
    i32.const 19
    i32.rotr
    i32.xor
    local.get 18
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 4
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 506948616
    i32.add
    local.get 4
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 5
    local.get 6
    i32.const 7
    i32.rotr
    local.get 6
    i32.const 18
    i32.rotr
    i32.xor
    local.get 6
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 14
    i32.add
    local.get 3
    i32.const 17
    i32.rotr
    local.get 3
    i32.const 19
    i32.rotr
    i32.xor
    local.get 3
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 5
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 659060556
    i32.add
    local.get 5
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 6
    local.get 7
    i32.const 7
    i32.rotr
    local.get 7
    i32.const 18
    i32.rotr
    i32.xor
    local.get 7
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 15
    i32.add
    local.get 4
    i32.const 17
    i32.rotr
    local.get 4
    i32.const 19
    i32.rotr
    i32.xor
    local.get 4
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 6
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 883997877
    i32.add
    local.get 6
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 7
    local.get 8
    i32.const 7
    i32.rotr
    local.get 8
    i32.const 18
    i32.rotr
    i32.xor
    local.get 8
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 16
    i32.add
    local.get 5
    i32.const 17
    i32.rotr
    local.get 5
    i32.const 19
    i32.rotr
    i32.xor
    local.get 5
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 7
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 958139571
    i32.add
    local.get 7
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 8
    local.get 9
    i32.const 7
    i32.rotr
    local.get 9
    i32.const 18
    i32.rotr
    i32.xor
    local.get 9
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 17
    i32.add
    local.get 6
    i32.const 17
    i32.rotr
    local.get 6
    i32.const 19
    i32.rotr
    i32.xor
    local.get 6
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 8
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1322822218
    i32.add
    local.get 8
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 9
    local.get 10
    i32.const 7
    i32.rotr
    local.get 10
    i32.const 18
    i32.rotr
    i32.xor
    local.get 10
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 18
    i32.add
    local.get 7
    i32.const 17
    i32.rotr
    local.get 7
    i32.const 19
    i32.rotr
    i32.xor
    local.get 7
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 9
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1537002063
    i32.add
    local.get 9
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 10
    local.get 11
    i32.const 7
    i32.rotr
    local.get 11
    i32.const 18
    i32.rotr
    i32.xor
    local.get 11
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 3
    i32.add
    local.get 8
    i32.const 17
    i32.rotr
    local.get 8
    i32.const 19
    i32.rotr
    i32.xor
    local.get 8
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 10
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1747873779
    i32.add
    local.get 10
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 11
    local.get 12
    i32.const 7
    i32.rotr
    local.get 12
    i32.const 18
    i32.rotr
    i32.xor
    local.get 12
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 4
    i32.add
    local.get 9
    i32.const 17
    i32.rotr
    local.get 9
    i32.const 19
    i32.rotr
    i32.xor
    local.get 9
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 11
    local.get 26
    local.get 23
    i32.const 6
    i32.rotr
    local.get 23
    i32.const 11
    i32.rotr
    i32.xor
    local.get 23
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 23
    local.get 24
    local.get 25
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 1955562222
    i32.add
    local.get 11
    i32.add
    local.tee 27
    local.get 22
    i32.add
    local.set 22
    local.get 27
    local.get 19
    i32.const 2
    i32.rotr
    local.get 19
    i32.const 13
    i32.rotr
    i32.xor
    local.get 19
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 20
    i32.and
    local.get 21
    local.get 19
    local.get 20
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 26
    local.get 12
    local.get 13
    i32.const 7
    i32.rotr
    local.get 13
    i32.const 18
    i32.rotr
    i32.xor
    local.get 13
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 5
    i32.add
    local.get 10
    i32.const 17
    i32.rotr
    local.get 10
    i32.const 19
    i32.rotr
    i32.xor
    local.get 10
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 12
    local.get 25
    local.get 22
    i32.const 6
    i32.rotr
    local.get 22
    i32.const 11
    i32.rotr
    i32.xor
    local.get 22
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 22
    local.get 23
    local.get 24
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const 2024104815
    i32.add
    local.get 12
    i32.add
    local.tee 27
    local.get 21
    i32.add
    local.set 21
    local.get 27
    local.get 26
    i32.const 2
    i32.rotr
    local.get 26
    i32.const 13
    i32.rotr
    i32.xor
    local.get 26
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 19
    i32.and
    local.get 20
    local.get 26
    local.get 19
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 25
    local.get 13
    local.get 14
    i32.const 7
    i32.rotr
    local.get 14
    i32.const 18
    i32.rotr
    i32.xor
    local.get 14
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 6
    i32.add
    local.get 11
    i32.const 17
    i32.rotr
    local.get 11
    i32.const 19
    i32.rotr
    i32.xor
    local.get 11
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 13
    local.get 24
    local.get 21
    i32.const 6
    i32.rotr
    local.get 21
    i32.const 11
    i32.rotr
    i32.xor
    local.get 21
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 21
    local.get 22
    local.get 23
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -2067236844
    i32.add
    local.get 13
    i32.add
    local.tee 27
    local.get 20
    i32.add
    local.set 20
    local.get 27
    local.get 25
    i32.const 2
    i32.rotr
    local.get 25
    i32.const 13
    i32.rotr
    i32.xor
    local.get 25
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 25
    local.get 26
    i32.and
    local.get 19
    local.get 25
    local.get 26
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 24
    local.get 14
    local.get 15
    i32.const 7
    i32.rotr
    local.get 15
    i32.const 18
    i32.rotr
    i32.xor
    local.get 15
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 7
    i32.add
    local.get 12
    i32.const 17
    i32.rotr
    local.get 12
    i32.const 19
    i32.rotr
    i32.xor
    local.get 12
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 14
    local.get 23
    local.get 20
    i32.const 6
    i32.rotr
    local.get 20
    i32.const 11
    i32.rotr
    i32.xor
    local.get 20
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 20
    local.get 21
    local.get 22
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1933114872
    i32.add
    local.get 14
    i32.add
    local.tee 27
    local.get 19
    i32.add
    local.set 19
    local.get 27
    local.get 24
    i32.const 2
    i32.rotr
    local.get 24
    i32.const 13
    i32.rotr
    i32.xor
    local.get 24
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 24
    local.get 25
    i32.and
    local.get 26
    local.get 24
    local.get 25
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 23
    local.get 15
    local.get 16
    i32.const 7
    i32.rotr
    local.get 16
    i32.const 18
    i32.rotr
    i32.xor
    local.get 16
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 8
    i32.add
    local.get 13
    i32.const 17
    i32.rotr
    local.get 13
    i32.const 19
    i32.rotr
    i32.xor
    local.get 13
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 15
    local.get 22
    local.get 19
    i32.const 6
    i32.rotr
    local.get 19
    i32.const 11
    i32.rotr
    i32.xor
    local.get 19
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 19
    local.get 20
    local.get 21
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1866530822
    i32.add
    local.get 15
    i32.add
    local.tee 27
    local.get 26
    i32.add
    local.set 26
    local.get 27
    local.get 23
    i32.const 2
    i32.rotr
    local.get 23
    i32.const 13
    i32.rotr
    i32.xor
    local.get 23
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 23
    local.get 24
    i32.and
    local.get 25
    local.get 23
    local.get 24
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 22
    local.get 16
    local.get 17
    i32.const 7
    i32.rotr
    local.get 17
    i32.const 18
    i32.rotr
    i32.xor
    local.get 17
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 9
    i32.add
    local.get 14
    i32.const 17
    i32.rotr
    local.get 14
    i32.const 19
    i32.rotr
    i32.xor
    local.get 14
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 16
    local.get 21
    local.get 26
    i32.const 6
    i32.rotr
    local.get 26
    i32.const 11
    i32.rotr
    i32.xor
    local.get 26
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 26
    local.get 19
    local.get 20
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1538233109
    i32.add
    local.get 16
    i32.add
    local.tee 27
    local.get 25
    i32.add
    local.set 25
    local.get 27
    local.get 22
    i32.const 2
    i32.rotr
    local.get 22
    i32.const 13
    i32.rotr
    i32.xor
    local.get 22
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 22
    local.get 23
    i32.and
    local.get 24
    local.get 22
    local.get 23
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 21
    local.get 17
    local.get 18
    i32.const 7
    i32.rotr
    local.get 18
    i32.const 18
    i32.rotr
    i32.xor
    local.get 18
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 10
    i32.add
    local.get 15
    i32.const 17
    i32.rotr
    local.get 15
    i32.const 19
    i32.rotr
    i32.xor
    local.get 15
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 17
    local.get 20
    local.get 25
    i32.const 6
    i32.rotr
    local.get 25
    i32.const 11
    i32.rotr
    i32.xor
    local.get 25
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 19
    local.get 25
    local.get 26
    local.get 19
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -1090935817
    i32.add
    local.get 17
    i32.add
    local.tee 27
    local.get 24
    i32.add
    local.set 24
    local.get 27
    local.get 21
    i32.const 2
    i32.rotr
    local.get 21
    i32.const 13
    i32.rotr
    i32.xor
    local.get 21
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 21
    local.get 22
    i32.and
    local.get 23
    local.get 21
    local.get 22
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 20
    local.get 18
    local.get 3
    i32.const 7
    i32.rotr
    local.get 3
    i32.const 18
    i32.rotr
    i32.xor
    local.get 3
    i32.const 3
    i32.shr_u
    i32.xor
    i32.add
    local.get 11
    i32.add
    local.get 16
    i32.const 17
    i32.rotr
    local.get 16
    i32.const 19
    i32.rotr
    i32.xor
    local.get 16
    i32.const 10
    i32.shr_u
    i32.xor
    i32.add
    local.set 18
    local.get 19
    local.get 24
    i32.const 6
    i32.rotr
    local.get 24
    i32.const 11
    i32.rotr
    i32.xor
    local.get 24
    i32.const 25
    i32.rotr
    i32.xor
    i32.add
    local.get 26
    local.get 24
    local.get 25
    local.get 26
    i32.xor
    i32.and
    i32.xor
    i32.add
    i32.const -965641998
    i32.add
    local.get 18
    i32.add
    local.tee 27
    local.get 23
    i32.add
    local.set 23
    local.get 27
    local.get 20
    i32.const 2
    i32.rotr
    local.get 20
    i32.const 13
    i32.rotr
    i32.xor
    local.get 20
    i32.const 22
    i32.rotr
    i32.xor
    i32.add
    local.get 20
    local.get 21
    i32.and
    local.get 22
    local.get 20
    local.get 21
    i32.or
    i32.and
    i32.or
    i32.add
    local.set 19
    local.get 2
    local.get 0
    i32.load
    local.get 19
    i32.add
    i32.store
    local.get 2
    local.get 0
    i32.load offset=4
    local.get 20
    i32.add
    i32.store offset=4
    local.get 2
    local.get 0
    i32.load offset=8
    local.get 21
    i32.add
    i32.store offset=8
    local.get 2
    local.get 0
    i32.load offset=12
    local.get 22
    i32.add
    i32.store offset=12
    local.get 2
    local.get 0
    i32.load offset=16
    local.get 23
    i32.add
    i32.store offset=16
    local.get 2
    local.get 0
    i32.load offset=20
    local.get 24
    i32.add
    i32.store offset=20
    local.get 2
    local.get 0
    i32.load offset=24
    local.get 25
    i32.add
    i32.store offset=24
    local.get 2
    local.get 0
    i32.load offset=28
    local.get 26
    i32.add
    i32.store offset=28)
  (func (;1;) (type 1) (param i32)
    (local i32)
    i32.const 0
    local.set 1
    block  ;; label = @1
      local.get 0
      i32.const 1
      i32.lt_u
      br_if 0 (;@1;)
      loop  ;; label = @2
        i32.const 0
        i32.const 64
        i32.const 128
        call 0
        i32.const 32
        i32.const 128
        i32.const 64
        call 0
        i32.const 96
        i32.const 96
        i32.load
        i32.const 64
        i32.load
        i32.xor
        i32.store
        i32.const 100
        i32.const 100
        i32.load
        i32.const 68
        i32.load
        i32.xor
        i32.store
        i32.const 104
        i32.const 104
        i32.load
        i32.const 72
        i32.load
        i32.xor
        i32.store
        i32.const 108
        i32.const 108
        i32.load
        i32.const 76
        i32.load
        i32.xor
        i32.store
        i32.const 112
        i32.const 112
        i32.load
        i32.const 80
        i32.load
        i32.xor
        i32.store
        i32.const 116
        i32.const 116
        i32.load
        i32.const 84
        i32.load
        i32.xor
        i32.store
        i32.const 120
        i32.const 120
        i32.load
        i32.const 88
        i32.load
        i32.xor
        i32.store
        i32.const 124
        i32.const 124
        i32.load
        i32.const 92
        i32.load
        i32.xor
        i32.store
        local.get 1
        i32.const 1
        i32.add
        local.tee 1
        local.get 0
        i32.lt_u
        br_if 0 (;@2;)
      end
    end)
  (memory (;0;) 1)
  (export "memory" (memory 0))
  (export "pbkdf2_rounds" (func 1)))
