### Modeled population against the 2020 Census, by city

| City | Set | Census 2020 | Pre-#157 | Error | #157 | Error | #157 + Overture fill | Error | Residential buildings with a levels tag | OSM share of residential buildings |
|---|---|---|---|---|---|---|---|---|---|---|
| Boulder | tuning | 108,250 | 113,684 | +5% | 92,818 | -14% | 95,567 | -12% | 2% | 84% |
| Ann Arbor | tuning | 123,851 | 132,479 | +7% | 115,482 | -7% | 116,434 | -6% | 7% | 97% |
| Cambridge | tuning | 118,403 | 123,160 | +4% | 116,559 | -2% | 116,955 | -1% | 26% | 94% |
| Berkeley | tuning | 124,321 | 93,587 | -25% | 88,405 | -29% | 88,677 | -29% | 3% | 99% |
| Madison | tuning | 269,840 | 298,115 | +10% | 253,592 | -6% | 264,522 | -2% | 4% | 92% |
| Chapel Hill | tuning | 61,960 | 73,878 | +19% | 63,523 | +3% | 64,318 | +4% | 7% | 96% |
| Pasadena | tuning | 138,699 | 187,669 | +35% | 137,569 | -1% | 140,903 | +2% | 2% | 92% |
| Fort Collins | tuning | 169,810 | 169,695 | -0% | 158,531 | -7% | 161,763 | -5% | 4% | 94% |
| Tempe | tuning | 180,587 | 218,547 | +21% | 199,255 | +10% | 206,527 | +14% | 1% | 91% |
| Eugene | tuning | 176,654 | 226,888 | +28% | 182,573 | +3% | 183,208 | +4% | 1% | 98% |
| New Haven | tuning | 134,023 | 56,172 | -58% | 52,950 | -60% | 52,950 | -60% | 2% | 100% |
| Baton Rouge | tuning | 227,470 | 238,154 | +5% | 233,677 | +3% | 233,677 | +3% | 66% | 100% |
| Durham | holdout | 283,506 | 257,495 | -9% | 231,913 | -18% | 235,978 | -17% | 1% | 98% |
| Evanston | holdout | 78,110 | 41,136 | -47% | 34,325 | -56% | 61,609 | -21% | 2% | 35% |
| Oak Park | holdout | 54,583 | 57,926 | +6% | 43,838 | -20% | 44,885 | -18% | 3% | 97% |
| Somerville | holdout | 81,045 | 56,595 | -30% | 52,384 | -35% | 52,569 | -35% | 9% | 98% |
| Bloomington | holdout | 79,168 | 109,575 | +38% | 88,251 | +11% | 88,601 | +12% | 3% | 98% |
| Des Moines | holdout | 214,133 | 62,312 | -71% | 55,608 | -74% | 168,078 | -22% | 30% | 11% |
| Dayton | holdout | 137,644 | 107,878 | -22% | 99,583 | -28% | 105,307 | -23% | 0% | 89% |
| Chattanooga | holdout | 181,099 | 169,046 | -7% | 148,465 | -18% | 187,804 | +4% | 4% | 73% |
| Providence | holdout | 190,934 | 86,428 | -55% | 82,863 | -57% | 83,434 | -56% | 0% | 99% |
| Plano | holdout | 285,494 | 456,584 | +60% | 366,051 | +28% | 368,853 | +29% | 0% | 97% |

### Options on OSM buildings (as the pipeline builds each city)

| Option | Tuning 12 (leave one out) | Hold-out 10 (fit on the 12) | All 22 (leave one out) | All 22 (in-sample, not a test) |
|---|---|---|---|---|
| Pre-#157 defaults | 18.2% [10.0%, 28.2%]; +4%; New Haven -58% | 34.5% [20.3%, 48.3%]; -14%; Des Moines -71% | 25.6% [17.1%, 34.8%]; -4%; Des Moines -71% | (no fit) |
| #157 defaults | 12.0% [4.6%, 22.3%]; -9%; New Haven -60% | 34.5% [22.9%, 47.4%]; -27%; Des Moines -74% | 22.3% [14.0%, 31.6%]; -17%; Des Moines -74% | (no fit) |
| #157 x one fitted constant | 12.8% [5.7%, 22.3%]; -3%; New Haven -58% | 34.1% [23.1%, 46.7%]; -25%; Des Moines -74% | 22.0% [14.6%, 30.6%]; -11%; Des Moines -72% | 21.7% [13.8%, 30.5%]; -12%; Des Moines -72% |
| Fitted levels (house, apartments, other) | 17.6% [9.7%, 27.0%]; -1%; New Haven -50% | 32.1% [20.5%, 45.5%]; -24%; Des Moines -74% | 22.0% [14.5%, 30.3%]; -8%; Des Moines -74% | 18.8% [11.0%, 27.6%]; -7%; Des Moines -74% |
| Fitted levels, with `residential` | 16.4% [8.9%, 25.5%]; -1%; New Haven -50% | 31.2% [19.1%, 45.0%]; -24%; Des Moines -74% | 21.5% [13.5%, 29.9%]; -8%; Des Moines -75% | 18.5% [10.7%, 27.2%]; -9%; Des Moines -74% |
| Fitted m2 per resident (detached, attached) | 13.6% [6.7%, 23.4%]; -2%; New Haven -58% | 34.4% [22.9%, 47.2%]; -26%; Des Moines -74% | 22.5% [14.8%, 31.5%]; -11%; Des Moines -73% | 21.6% [13.7%, 30.8%]; -12%; Des Moines -73% |
| #157 x one constant per Census region | 23.5% [9.6%, 44.3%]; +9%; Cambridge +127% | 33.7% [23.0%, 45.6%]; -25%; Des Moines -72% | 28.0% [18.1%, 40.3%]; -4%; Cambridge +127% | 19.7% [11.8%, 28.4%]; -9%; Des Moines -72% |

Each cell: mean absolute percentage error [95% bootstrap interval over cities]; mean signed error; worst city.

Cities more than 20% off (they would open calibrated):

| Option | Tuning 12 | Hold-out 10 (fit on the 12) | All 22 (leave one out) |
|---|---|---|---|
| Pre-#157 defaults | 5 of 12 | 7 of 10 | 12 of 22 |
| #157 defaults | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one fitted constant | 2 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels (house, apartments, other) | 3 of 12 | 6 of 10 | 9 of 22 |
| Fitted levels, with `residential` | 3 of 12 | 6 of 10 | 8 of 22 |
| Fitted m2 per resident (detached, attached) | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one constant per Census region | 3 of 12 | 8 of 10 | 12 of 22 |

Change in MAPE against the #157 defaults, all 22 cities, leave one out (negative: better):

| Option | MAPE minus #157's | 95% interval (paired, over cities) |
|---|---|---|
| Pre-#157 defaults | +3.3 points | [-2.3, +9.6] |
| #157 x one fitted constant | -0.2 points | [-2.4, +2.2] |
| Fitted levels (house, apartments, other) | -0.3 points | [-5.4, +5.6] |
| Fitted levels, with `residential` | -0.8 points | [-5.8, +4.6] |
| Fitted m2 per resident (detached, attached) | +0.3 points | [-2.0, +2.8] |
| #157 x one constant per Census region | +5.7 points | [-3.3, +19.6] |

Without New Haven (untagged building heights, #69), all 21 cities, leave one out:

| Option | MAPE [95%] | Mean signed | Worst | Over 20% |
|---|---|---|---|---|
| Pre-#157 defaults | 24.0% [16.1%, 33.1%] | -1% | Des Moines -71% | 11 of 21 |
| #157 defaults | 20.4% [12.3%, 29.5%] | -15% | Des Moines -74% | 7 of 21 |
| #157 x one fitted constant | 20.3% [12.9%, 28.7%] | -9% | Des Moines -72% | 7 of 21 |
| Fitted levels (house, apartments, other) | 20.6% [13.1%, 29.4%] | -6% | Des Moines -74% | 8 of 21 |
| Fitted levels, with `residential` | 20.1% [12.4%, 29.0%] | -6% | Des Moines -75% | 7 of 21 |
| Fitted m2 per resident (detached, attached) | 20.9% [13.5%, 29.8%] | -9% | Des Moines -73% | 7 of 21 |
| #157 x one constant per Census region | 27.4% [17.1%, 40.6%] | -3% | Cambridge +127% | 11 of 21 |

### Options on Overture footprints added where OSM has none, in every city

| Option | Tuning 12 (leave one out) | Hold-out 10 (fit on the 12) | All 22 (leave one out) | All 22 (in-sample, not a test) |
|---|---|---|---|---|
| Pre-#157 defaults | 19.6% [11.2%, 29.3%]; +6%; New Haven -58% | 26.3% [15.6%, 37.9%]; -2%; Plano +61% | 22.7% [15.7%, 30.1%]; +2%; Plano +61% | (no fit) |
| #157 defaults | 11.7% [4.0%, 22.6%]; -7%; New Haven -60% | 23.7% [15.9%, 32.7%]; -15%; Providence -56% | 17.2% [11.0%, 24.6%]; -11%; New Haven -60% | (no fit) |
| #157 x one fitted constant | 12.1% [4.6%, 22.6%]; -6%; New Haven -60% | 23.5% [16.0%, 32.0%]; -14%; Providence -56% | 17.4% [11.2%, 24.6%]; -9%; New Haven -60% | 17.0% [10.8%, 24.4%]; -9%; New Haven -60% |
| Fitted levels (house, apartments, other) | 17.5% [10.2%, 25.9%]; -3%; New Haven -51% | 22.0% [15.0%, 30.9%]; -14%; Providence -54% | 18.8% [13.7%, 24.3%]; -6%; New Haven -51% | 15.2% [9.6%, 21.5%]; -4%; New Haven -51% |
| Fitted levels, with `residential` | 16.6% [9.5%, 25.2%]; -4%; New Haven -53% | 21.8% [14.8%, 30.3%]; -14%; Providence -54% | 17.8% [12.8%, 23.6%]; -6%; New Haven -53% | 14.8% [9.0%, 21.1%]; -4%; New Haven -52% |
| Fitted m2 per resident (detached, attached) | 13.4% [6.3%, 23.1%]; -5%; New Haven -60% | 24.1% [16.1%, 33.0%]; -16%; Providence -57% | 18.2% [12.2%, 25.0%]; -8%; New Haven -60% | 17.0% [10.8%, 24.1%]; -9%; New Haven -60% |
| #157 x one constant per Census region | 23.7% [9.8%, 44.9%]; +9%; Cambridge +126% | 22.6% [14.6%, 31.7%]; -15%; Providence -56% | 22.5% [14.0%, 34.5%]; +1%; Cambridge +126% | 14.5% [8.6%, 21.1%]; +0%; Cambridge +52% |

Each cell: mean absolute percentage error [95% bootstrap interval over cities]; mean signed error; worst city.

Cities more than 20% off (they would open calibrated):

| Option | Tuning 12 | Hold-out 10 (fit on the 12) | All 22 (leave one out) |
|---|---|---|---|
| Pre-#157 defaults | 6 of 12 | 4 of 10 | 10 of 22 |
| #157 defaults | 2 of 12 | 6 of 10 | 8 of 22 |
| #157 x one fitted constant | 2 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels (house, apartments, other) | 3 of 12 | 6 of 10 | 8 of 22 |
| Fitted levels, with `residential` | 2 of 12 | 6 of 10 | 7 of 22 |
| Fitted m2 per resident (detached, attached) | 2 of 12 | 6 of 10 | 6 of 22 |
| #157 x one constant per Census region | 4 of 12 | 4 of 10 | 8 of 22 |

Change in MAPE against the #157 defaults, all 22 cities, leave one out (negative: better):

| Option | MAPE minus #157's | 95% interval (paired, over cities) |
|---|---|---|
| Pre-#157 defaults | +5.5 points | [-0.1, +11.3] |
| #157 x one fitted constant | +0.2 points | [-0.4, +0.8] |
| Fitted levels (house, apartments, other) | +1.6 points | [-2.4, +5.9] |
| Fitted levels, with `residential` | +0.7 points | [-3.2, +4.7] |
| Fitted m2 per resident (detached, attached) | +1.0 points | [-0.1, +2.2] |
| #157 x one constant per Census region | +5.3 points | [-3.6, +18.8] |

Without New Haven (untagged building heights, #69), all 21 cities, leave one out:

| Option | MAPE [95%] | Mean signed | Worst | Over 20% |
|---|---|---|---|---|
| Pre-#157 defaults | 21.0% [14.5%, 28.1%] | +5% | Plano +61% | 9 of 21 |
| #157 defaults | 15.1% [9.8%, 21.1%] | -8% | Providence -56% | 7 of 21 |
| #157 x one fitted constant | 15.3% [10.0%, 21.7%] | -7% | Providence -56% | 7 of 21 |
| Fitted levels (house, apartments, other) | 17.3% [12.7%, 22.3%] | -4% | Providence -48% | 7 of 21 |
| Fitted levels, with `residential` | 16.2% [11.8%, 21.3%] | -4% | Providence -47% | 6 of 21 |
| Fitted m2 per resident (detached, attached) | 16.2% [11.3%, 22.0%] | -6% | Providence -55% | 5 of 21 |
| #157 x one constant per Census region | 21.7% [13.2%, 34.3%] | +3% | Cambridge +126% | 7 of 21 |

### Fitted parameters (fit on all 22)

| Buildings | Option | Parameters |
|---|---|---|
| asbuilt | #157 x one fitted constant | scale 1.06 |
| asbuilt | Fitted levels (house, apartments, other) | lv_house 1.31, lv_apt 1.13, lv_other 2.36 |
| asbuilt | Fitted levels, with `residential` | lv_house 1.27, lv_apt 1.44, lv_res 2.83, lv_other 2.13 |
| asbuilt | Fitted m2 per resident (detached, attached) | per_det 101, per_att 47.6 |
| asbuilt | #157 x one constant per Census region | Midwest 1.07, Northeast 1.55, South 0.975, West 1.01 |
| fill | #157 x one fitted constant | scale 1.02 |
| fill | Fitted levels (house, apartments, other) | lv_house 1.27, lv_apt 1.41, lv_other 2.1 |
| fill | Fitted levels, with `residential` | lv_house 1.26, lv_apt 1.5, lv_res 3, lv_other 1.99 |
| fill | Fitted m2 per resident (detached, attached) | per_det 107, per_att 47.4 |
| fill | #157 x one constant per Census region | Midwest 1.22, Northeast 1.54, South 0.964, West 0.985 |

### Census counts

| City | Place FIPS | PL 94-171 count | Pipeline count (NHGIS) |
|---|---|---|---|
| Boulder | 0807850 | 108,250 | 108,250 |
| Ann Arbor | 2603000 | 123,851 | 123,851 |
| Cambridge | 2511000 | 118,403 | 118,403 |
| Berkeley | 0606000 | 124,321 | 124,321 |
| Madison | 5548000 | 269,840 | 269,840 |
| Chapel Hill | 3711800 | 61,960 | 61,960 |
| Pasadena | 0656000 | 138,699 | 138,699 |
| Fort Collins | 0827425 | 169,810 | 169,810 |
| Tempe | 0473000 | 180,587 | 180,587 |
| Eugene | 4123850 | 176,654 | 176,654 |
| New Haven | 0952000 | 134,023 | 134,023 |
| Baton Rouge | 2205000 | 227,470 | 227,470 |
| Durham | 3719000 | 283,506 |  |
| Evanston | 1724582 | 78,110 |  |
| Oak Park | 1754885 | 54,583 |  |
| Somerville | 2562535 | 81,045 |  |
| Bloomington | 1805860 | 79,168 |  |
| Des Moines | 1921000 | 214,133 |  |
| Dayton | 3921000 | 137,644 |  |
| Chattanooga | 4714000 | 181,099 |  |
| Providence | 4459000 | 190,934 |  |
| Plano | 4858016 | 285,494 |  |
