// End-to-end avatar imports, palm alignment, third-person camera and GPU cleanup.
// bun tools/avatar.ts https://localhost:4173 [optional real humanoid.glb]
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from './browser.ts';
import { POSE } from '../src/render/handPose.ts';
import { PNG } from 'pngjs';
import { humanoidGlb, humanoidGltf } from '../tests/helpers/avatar.ts';

declare const window: Window & { __game: any; __avatarDisposals: number };
const dir = await fs.mkdtemp( path.join( os.tmpdir(), 'skystreet-avatar-' ) );
const fixture = path.join( dir, 'humanoid.glb' );
const replacement = path.join( dir, 'replacement.glb' );
const invalid = path.join( dir, 'invalid.glb' );
const gltf = path.join( dir, 'character.gltf' );
const buffer = path.join( dir, 'body mesh.bin' );
const texture = path.join( dir, 'albedo +#.png' );
const { json, binary } = humanoidGltf();
json.images = [ { uri: 'textures/albedo%20+%23.png' } ];
json.textures = [ { source: 0 } ];
json.materials[ 0 ].pbrMetallicRoughness.baseColorTexture = { index: 0 };
await fs.writeFile( gltf, JSON.stringify( json ) );
await fs.writeFile( buffer, binary );
const png = new PNG( { width: 2, height: 2 } );
png.data.fill( 255 );
await fs.writeFile( texture, PNG.sync.write( png ) );
await fs.writeFile( fixture, new Uint8Array( humanoidGlb() ) );
await fs.copyFile( fixture, replacement );
await fs.writeFile( invalid, 'invalid GLB' );
const browser = await launchBrowser();
try {

	const page = await browser.newPage(), errors: string[] = [];
	page.on( 'pageerror', ( error ) => { errors.push( String( error ) ); console.error( error ); } );
	page.on( 'console', ( message ) => { if ( message.type() === 'error' ) errors.push( message.text() ); } );
	const ready = async () => {

		await page.waitForFunction( () => window.__game?.sim && ! ( document.getElementById( 'avatar-upload' ) as HTMLButtonElement ).disabled ).catch( async ( error ) => {

			console.error( await page.evaluate( () => ( { game: !! window.__game, status: document.getElementById( 'avatar-status' )?.textContent,
				world: document.getElementById( 'status' )?.textContent } ) ) );
			throw error;

		} );

	};
	const status = () => page.$eval( '#avatar-status', ( el ) => el.textContent );
	const upload = async ( ...files: string[] ) => {

		await ( await page.$( 'input#avatar-file' ) )!.uploadFile( ...files );
		await page.waitForFunction( () => ! ( document.getElementById( 'avatar-upload' ) as HTMLButtonElement ).disabled );

	};
	await page.goto( process.argv[ 2 ] || 'https://localhost:4173', { waitUntil: 'load' } );
	await ready();
	console.log( 'Initial load ready' );
	await upload( fixture );
	assert.match( ( await status() )!, /Модель: humanoid.glb/ );
	console.log( 'Fixture installed/restored' );
	const pose = await page.evaluate( () => {

		const g = window.__game; g.manual = true; g.setPlaying( true );
		g.forceView = { yaw: 0.3, pitch: - 0.65 }; g.advance( 30 );
		const avatar = g.scene.getObjectByName( 'player-avatar' );
		if ( ! avatar?.visible ) throw new Error( 'Avatar is not visible during play' );
		const hands = [ 'mixamorigLeftHand', 'mixamorigRightHand' ].map( ( name, i ) => {

			const bone = avatar.getObjectByName( name );
			return bone.getWorldPosition( bone.position.clone() ).distanceTo( g.hands[ i ].root.position );

		} );
		g.renderer.render( g.scene, g.camera );
		const generatedGlovesHidden = g.hands.every( ( h ) => h.pose.children.every( ( child ) => child === h.screenMount || ! child.visible ) );
		const start = performance.now(); g.advance( 144 );
		return { hands, generatedGlovesHidden, updateMs: ( performance.now() - start ) / 144 };

	} );
	assert.ok( pose.hands.every( ( distance ) => distance < 0.01 ), JSON.stringify( pose ) );
	assert.ok( pose.generatedGlovesHidden );
	const cameraReport = await page.evaluate( async () => {

		const g = window.__game;
		const avatar = g.scene.getObjectByName( 'player-avatar' );
		const head = avatar.getObjectByName( 'mixamorigHead' );
		g.menuAction( 'camera:enabled' );
		const screen = g.scene.getObjectByName( 'third-person-screen' );
		const originalRender = g.renderer.render;
		let fullHeadFrames = 0;
		let insetTarget: any = null;
		g.renderer.render = function ( scene, camera ) {

			if ( camera.name === 'third-person-camera' ) {

				insetTarget = this.getRenderTarget();

				if ( head.scale.x < 0.9 ) throw new Error( 'Third-person camera must see the full head' );
				if ( this.xr.enabled ) throw new Error( 'Inset camera must render without XR camera substitution' );
				fullHeadFrames ++;

			}
			return originalRender.call( this, scene, camera );

		};
		const frames = async () => {

			for ( let i = 0; i < 6; i ++ ) await new Promise<void>( ( resolve ) => requestAnimationFrame( () => resolve() ) );

		};
		await frames();
		g.renderer.render = originalRender;
		if ( ! screen.visible || ! fullHeadFrames ) throw new Error( 'Third-person inset is not rendering' );
		const radar = document.getElementById( 'radar' )!;
		const corner = g.camera.position.clone().set( screen.position.x, screen.position.y - screen.scale.y * 0.375, - 1 )
			.applyMatrix4( g.camera.matrixWorld ).project( g.camera );
		const insetBottom = ( 1 - corner.y ) * window.innerHeight / 2;
		if ( ! radar.hidden && radar.getBoundingClientRect().top < insetBottom ) throw new Error( 'Desktop radar overlaps the third-person inset' );
		if ( ! g.renderer.xr.enabled || g.renderer.getRenderTarget() !== null ) throw new Error( 'Main renderer state was not restored' );
		if ( Math.abs( head.scale.x - 0.001 ) > 1e-6 ) throw new Error( 'First-person head visibility was not restored' );
		const fixedPosition = g.sim.player.pos.clone();
		g.openMenu( 'camera' );
		g.menuAction( 'camera:edit' );
		const before = JSON.parse( localStorage.getItem( 'flyvr.settings' ) ).camera;
		g.desktop.keys.add( 'ArrowRight' ); g.desktop.keys.add( 'KeyW' );
		g.advance( 20 );
		g.desktop.keys.clear();
		g.menuAction( 'camera:pin' );
		const pinned = JSON.parse( localStorage.getItem( 'flyvr.settings' ) ).camera;
		if ( pinned.yaw === before.yaw || pinned.distance >= before.distance ) throw new Error( 'Stick orbit and zoom did not change the camera' );
		if ( g.sim.player.pos.distanceTo( fixedPosition ) > 1e-6 ) throw new Error( 'Camera editing moved the player' );
		g.menuAction( 'camera:edit' );
		g.desktop.keys.add( 'ArrowRight' ); g.advance( 10 ); g.desktop.keys.clear();
		g.menuAction( 'camera:cancel' );
		const cancelled = JSON.parse( localStorage.getItem( 'flyvr.settings' ) ).camera;
		if ( cancelled.yaw !== pinned.yaw || cancelled.distance !== pinned.distance ) throw new Error( 'Camera cancel did not restore the pinned view' );
		let disposed = false;
		insetTarget.addEventListener( 'dispose', () => { disposed = true; } );
		g.menuAction( 'camera:enabled' );
		await frames();
		if ( screen.visible || screen.material.map !== null || ! disposed ) throw new Error( 'Disabling the inset must release its render target' );
		g.closeMenu();
		return { fullHeadFrames, pinnedYaw: pinned.yaw, pinnedDistance: pinned.distance };

	} );
	console.log( 'Third-person inset, editing, pin/cancel and GPU cleanup passed.', cameraReport );
	await upload( invalid );
	assert.match( ( await status() )!, /Модель не загружена/ );
	assert.equal( await page.evaluate( () => !! window.__game.scene.getObjectByName( 'player-avatar' ) ), true );
	await page.reload( { waitUntil: 'load' } ); await ready();
	assert.match( ( await status() )!, /Модель: humanoid.glb/ );
	console.log( 'Fixture installed/restored' );
	assert.equal( await page.$eval( '#third-person-settings input[data-camera=yaw]', ( input ) => Number( ( input as HTMLInputElement ).value ) ), cameraReport.pinnedYaw );
	await upload( gltf );
	assert.match( ( await status() )!, /Не найден.*body%20mesh.bin/ );
	assert.equal( await page.evaluate( () => !! window.__game.scene.getObjectByName( 'player-avatar' ) ), true );
	await upload( texture, gltf, buffer );
	assert.equal( await status(), 'Модель: character.gltf' );
	await page.reload( { waitUntil: 'load' } );
	await ready();
	assert.equal( await status(), 'Модель: character.gltf' );
	const textureLoaded = await page.evaluate( () => {

		let found = false;
		window.__game.scene.getObjectByName( 'player-avatar' ).traverse( ( node ) => {

			if ( node.isMesh && node.material.map?.image?.width === 2 ) found = true;

		} );
		return found;

	} );
	assert.ok( textureLoaded, 'External glTF texture survives reload' );
	// Folder selection preserves full paths even when filenames occur in several directories.
	const folderFiles = await Promise.all( [
		[ gltf, 'kit/character.gltf' ],
		[ buffer, 'kit/geometry/body mesh.bin' ],
		[ texture, 'kit/textures/albedo +#.png' ],
		[ texture, 'kit/other/albedo +#.png' ],
	].map( async ( [ file, relativePath ] ) => ( {
		name: path.basename( file ), relativePath, bytes: Array.from( await fs.readFile( file ) ),
	} ) ) );
	await page.evaluate( ( files ) => {

		const transfer = new DataTransfer();
		for ( const { name, relativePath, bytes } of files ) {

			const file = new File( [ new Uint8Array( bytes ) ], name );
			Object.defineProperty( file, 'webkitRelativePath', { value: relativePath } );
			transfer.items.add( file );

		}
		const input = document.getElementById( 'avatar-folder' ) as HTMLInputElement;
		input.files = transfer.files;
		input.dispatchEvent( new Event( 'change', { bubbles: true } ) );

	}, folderFiles );
	await page.waitForFunction( () => ! ( document.getElementById( 'avatar-upload' ) as HTMLButtonElement ).disabled );
	assert.equal( await status(), 'Модель: character.gltf' );
	await page.reload( { waitUntil: 'load' } );
	await ready();
	assert.equal( await status(), 'Модель: character.gltf' );
	const watchDisposal = () => page.evaluate( () => {

		window.__avatarDisposals = 0;
		window.__game.scene.getObjectByName( 'player-avatar' ).traverse( ( node ) => {

			if ( node.isMesh ) node.geometry.addEventListener( 'dispose', () => window.__avatarDisposals ++ );

		} );

	} );
	const replacementFile = process.argv[ 3 ] ? path.resolve( process.argv[ 3 ] ) : replacement;
	await watchDisposal();
	await upload( replacementFile );
	assert.equal( await status(), `Модель: ${path.basename( replacementFile )}` );
	assert.ok( await page.evaluate( () => window.__avatarDisposals > 0 ) );
	const palmReport = await page.evaluate( ( tilt ) => {

		const g = window.__game;
		g.manual = true;
		g.setPlaying( true );
		g.forceView = { yaw: 0.5, pitch: - 0.8 };
		g.advance( 30 );
		g.renderer.render( g.scene, g.camera );
		const model = g.scene.getObjectByName( 'player-avatar' );
		model.traverse( ( node ) => {

			if ( node.isBone && ! Number.isFinite( node.matrixWorld.determinant() ) ) throw new Error( 'Invalid replacement model pose' );

		} );
		const report: { side: string; forwardDot: number; radialDot: number }[] = [];
		for ( const [ index, name ] of [ 'handL', 'handR' ].entries() ) {

			const wrist = model.getObjectByName( name );
			if ( ! wrist ) continue;
			const joints: Record<string, any> = {};
			wrist.traverse( ( bone ) => {

				for ( const finger of [ 'middle', 'index', 'pinky' ] ) if ( bone.isBone && ! joints[ finger ] && bone.name.toLowerCase().includes( finger ) ) joints[ finger ] = bone;

			} );
			if ( ! joints.middle || ! joints.index || ! joints.pinky ) continue;
			const world = ( bone ) => bone.getWorldPosition( bone.position.clone() );
			const forward = world( joints.middle ).sub( world( wrist ) ).normalize();
			const radial = world( joints.index ).sub( world( joints.pinky ) );
			radial.addScaledVector( forward, - radial.dot( forward ) ).normalize();
			const controller = g.hands[ index ].root.quaternion;
			const expectedForward = forward.clone().set( 0, Math.sin( tilt ), - Math.cos( tilt ) ).applyQuaternion( controller );
			const expectedRadial = radial.clone().set( 0, Math.cos( tilt ), Math.sin( tilt ) ).applyQuaternion( controller );
			report.push( { side: name, forwardDot: forward.dot( expectedForward ), radialDot: radial.dot( expectedRadial ) } );

		}
		return report;

	}, POSE.tilt );
	assert.ok( palmReport.every( ( hand ) => hand.forwardDot > 0.999 && hand.radialDot > 0.999 ), JSON.stringify( palmReport ) );
	if ( palmReport.length ) console.log( 'Real-model palm alignment passed.', palmReport );

	if ( process.env.SHOTS ) {

		await page.evaluate( async () => {

			window.__game.menuAction( 'camera:enabled' );
			for ( let i = 0; i < 6; i ++ ) await new Promise<void>( ( resolve ) => requestAnimationFrame( () => resolve() ) );

		} );
		await fs.mkdir( process.env.SHOTS, { recursive: true } );
		await page.screenshot( { path: path.join( process.env.SHOTS, 'avatar-third-person.png' ) } );

	}
	await watchDisposal();
	await page.evaluate( () => document.getElementById( 'avatar-reset' )!.click() );
	await page.waitForFunction( () => ( document.getElementById( 'avatar-reset' ) as HTMLButtonElement ).disabled && ! ( document.getElementById( 'avatar-upload' ) as HTMLButtonElement ).disabled );
	assert.ok( await page.evaluate( () => window.__avatarDisposals > 0 ) );
	await page.reload( { waitUntil: 'load' } ); await ready();
	assert.match( ( await status() )!, /Стандартные руки/ );
	assert.deepEqual( errors, [] );
	console.log( 'GLB/glTF upload, external buffers/textures, folders, IK, persistence, replacement and disposal passed.', pose );

} finally {

	await browser.close(); await fs.rm( dir, { recursive: true, force: true } );

}
