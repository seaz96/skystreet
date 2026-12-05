import { test, expect } from 'bun:test';
import * as THREE from 'three';
import { ThirdPersonView, thirdPersonSettings } from '../src/render/thirdPersonView.ts';
import { makeInput } from '../src/physics/input.ts';

test( 'Third-person camera follows translation and optionally player heading', () => {

	const settings = thirdPersonSettings( { yaw: 0, pitch: 0, distance: 4, height: 1 } );
	const view = new ThirdPersonView( settings );
	const head = new THREE.Vector3( 10, 1.65, 20 );
	view.placeCamera( head, 0, 0 );
	expect( view.camera.position.toArray() ).toEqual( [ 10, 1, 24 ] );
	view.placeCamera( head, 0, Math.PI / 2 );
	expect( view.camera.position.distanceTo( new THREE.Vector3( 14, 1, 20 ) ) ).toBeLessThan( 1e-5 );
	settings.followYaw = false;
	head.add( new THREE.Vector3( 100, 2, 50 ) );
	view.placeCamera( head, 2, Math.PI / 2 );
	expect( view.camera.position.toArray() ).toEqual( [ 110, 3, 74 ] );

} );

test( 'Third-person editing supports orbit, zoom, height, pin and cancellation', () => {

	const settings = thirdPersonSettings();
	const view = new ThirdPersonView( settings );
	const original = { ...settings };
	const input = makeInput();
	input.look.set( 1, 1 ); input.move.set( 1, 1 );
	view.beginEdit();
	view.updateControls( input, 0.5 );
	expect( settings.enabled ).toBe( true );
	expect( settings.distance ).toBeLessThan( original.distance );
	expect( settings.height ).toBeGreaterThan( original.height );
	expect( settings.pitch ).toBeGreaterThan( original.pitch );
	view.finishEdit( false );
	expect( settings ).toEqual( original );
	view.beginEdit();
	view.updateControls( input, 0.1 );
	const pinned = { ...settings };
	view.finishEdit();
	view.updateControls( input, 1 );
	expect( settings ).toEqual( pinned );
	expect( view.editing ).toBe( false );

} );
