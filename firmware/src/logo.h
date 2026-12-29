// CircleCast logo on the round display: ring of friends, one amber sender dot with waves.
// Boot: ring draws, dots appear, waves run while connecting.
// New message: amber dot jumps to a random dot, waves run toward the center,
// logo fades out, then the usual message layout (sender on top, text centered) or the picture.
// Message gone (past the retention period): logo fades back in with the amber dot top left.
#pragma once

#include <Arduino.h>
#include "circle_mark.h"

void logoIntro();        // blocking (~2 s): draws ring and dots, then waves while connecting
void logoConnecting();   // animated waves from the sender dot (driven by logoTick)
void logoReady(bool waves = true);   // static idle logo; without waves for the standby clock in the middle
void logoNotify(const String& text, bool own = false, const CircleMark& circle = CircleMark(), bool picture = false, const VaultMark& vault = VaultMark());   // start message animation, own = sent by this pager; another circle: ring in its colour; picture = ends with the stored picture (Patch 93b); vault = a secret message (v0.10.0)
void logoAck();          // stored message dropped: fade the idle logo back in
void logoHide();         // something else took over the screen
bool logoVisible();      // logo (or one of its animations) is on screen
bool logoIsIdle();       // idle or connecting logo, i.e. nothing worth keeping on screen
void logoTick();         // call often (loop, waitMs); draws the next animation frame
