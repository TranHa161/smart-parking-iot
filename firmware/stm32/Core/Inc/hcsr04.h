#ifndef HCSR04_H
#define HCSR04_H

#include "stm32f4xx_hal.h"

#define HCSR04_MAX_CM         100U
#define HCSR04_OUT_OF_RANGE   999U

/**
 * Do khoang cach (cm). Tra ve HCSR04_OUT_OF_RANGE neu khong co vat can trong
 * tam do hoac khong nhan duoc xung echo hop le.
 * ECHO cua HC-SR04 ra 5V: chi noi vao chan 5V-tolerant (PB10, PC4, PB15).
 */
float HCSR04_ReadCm(GPIO_TypeDef *trig_port, uint16_t trig_pin,
                    GPIO_TypeDef *echo_port, uint16_t echo_pin);

#endif /* HCSR04_H */
