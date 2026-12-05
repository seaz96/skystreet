import * as THREE from 'three';
import type { Input } from '../physics/input.ts';
import type { AvatarController } from '../avatar/ui.ts';

export interface ThirdPersonSettings {
	enabled: boolean;
	followYaw: boolean;
	yaw: number;
	pitch: number;
	distance: number;
	height: number;
}

export const CAMERA_LIMITS = {
	yaw: { min: - 180, max: 180, step: 15 },
	pitch: { min: - 45, max: 75, step: 5 },
	distance: { min: 1, max: 12, step: 0.5 },
	height: { min: 0, max: 2.5, step: 0.1 },
};
export type CameraAxis = keyof typeof CAMERA_LIMITS;

export function thirdPersonSettings( saved: Partial<ThirdPersonSettings> = {} ): ThirdPersonSettings {

	const settings: ThirdPersonSettings = { enabled: false, followYaw: true, yaw: 150, pitch: 12, distance: 4, height: 1 };
	settings.enabled = saved.enabled === true;
	settings.followYaw = saved.followYaw !== false;
	for ( const axis of Object.keys( CAMERA_LIMITS ) as CameraAxis[] ) {

		const value = saved[ axis ];
		const { min, max } = CAMERA_LIMITS[ axis ];
		if ( typeof value === 'number' && Number.isFinite( value ) ) settings[ axis ] = THREE.MathUtils.clamp( value, min, max );

	}
	return settings;

}

export class ThirdPersonView {

	readonly camera = new THREE.PerspectiveCamera( 45, 4 / 3, 0.05, 3000 );
	readonly screen = new THREE.Mesh( new THREE.PlaneGeometry( 1, 0.75 ), new THREE.MeshBasicMaterial( {
		depthTest: false, depthWrite: false, fog: false, toneMapped: false,
	} ) );
	private target: THREE.WebGLRenderTarget | null = null;
	private lookAt = new THREE.Vector3();
	private viewport = new THREE.Vector4();
	private scissor = new THREE.Vector4();
	private visibility: boolean[] = [];
	private previousSettings: ThirdPersonSettings | null = null;
	private lastFrame = - Infinity;

	constructor( readonly settings: ThirdPersonSettings ) {

		this.camera.name = 'third-person-camera';
		this.screen.name = 'third-person-screen';
		this.screen.renderOrder = 30;
		this.screen.visible = false;
		this.screen.frustumCulled = false;

	}

	get editing() { return this.previousSettings !== null; }

	beginEdit() {

		if ( this.editing ) return;
		this.previousSettings = { ...this.settings };
		this.settings.enabled = true;

	}

	finishEdit( pin = true ) {

		if ( ! pin && this.previousSettings ) Object.assign( this.settings, this.previousSettings );
		this.previousSettings = null;

	}

	updateControls( input: Pick<Input, 'look' | 'move'>, dt: number ) {

		if ( ! this.editing ) return;
		this.settings.yaw = THREE.MathUtils.euclideanModulo( this.settings.yaw + input.look.x * dt * 90 + 180, 360 ) - 180;
		const { pitch, distance, height } = CAMERA_LIMITS;
		this.settings.pitch = THREE.MathUtils.clamp( this.settings.pitch + input.look.y * dt * 60, pitch.min, pitch.max );
		this.settings.distance = THREE.MathUtils.clamp( this.settings.distance - input.move.y * dt * 3, distance.min, distance.max );
		this.settings.height = THREE.MathUtils.clamp( this.settings.height + input.move.x * dt, height.min, height.max );

	}

	placeCamera( head: THREE.Vector3, feetY: number, heading: number ) {

		const yaw = THREE.MathUtils.degToRad( this.settings.yaw ) + ( this.settings.followYaw ? heading : 0 );
		const pitch = THREE.MathUtils.degToRad( this.settings.pitch );
		const horizontal = Math.cos( pitch ) * this.settings.distance;
		this.lookAt.set( head.x, feetY + this.settings.height, head.z );
		this.camera.position.set( Math.sin( yaw ) * horizontal, Math.sin( pitch ) * this.settings.distance, Math.cos( yaw ) * horizontal ).add( this.lookAt );
		this.camera.lookAt( this.lookAt );
		this.camera.updateMatrixWorld( true );

	}

	private placeScreen( camera: THREE.PerspectiveCamera, vr: boolean ) {

		if ( vr ) {

			this.screen.position.set( 0.5, 0.47, - 1 );
			this.screen.scale.setScalar( 0.44 );

		} else {

			const halfHeight = Math.tan( THREE.MathUtils.degToRad( camera.fov ) / 2 );
			const width = Math.min( halfHeight * 0.8, halfHeight * camera.aspect * 0.8 );
			const height = width * 0.75;
			const margin = halfHeight * 0.05;
			this.screen.position.set( halfHeight * camera.aspect - width / 2 - margin, halfHeight - height / 2 - margin, - 1 );
			this.screen.scale.setScalar( width );

		}
		this.screen.updateMatrixWorld( true );

	}

	render(
		renderer: THREE.WebGLRenderer, scene: THREE.Scene, mainCamera: THREE.PerspectiveCamera,
		avatar: AvatarController, head: THREE.Vector3, feetY: number, playing: boolean,
		overlays: readonly THREE.Object3D[],
	) {

		this.screen.visible = this.settings.enabled && avatar.active && playing;
		if ( ! this.screen.visible ) {

			if ( this.target ) {

				this.target.dispose();
				this.target = null;
				this.screen.material.map = null;

			}
			this.lastFrame = - Infinity;
			return;

		}
		this.placeScreen( mainCamera, renderer.xr.isPresenting );
		const now = performance.now();
		if ( now - this.lastFrame < 1000 / 30 ) return;
		this.lastFrame = now;
		this.target ??= new THREE.WebGLRenderTarget( 512, 384 );
		if ( this.screen.material.map !== this.target.texture ) {

			this.screen.material.map = this.target.texture;
			this.screen.material.needsUpdate = true;

		}
		this.placeCamera( head, feetY, avatar.heading );
		const previousTarget = renderer.getRenderTarget();
		const xrEnabled = renderer.xr.enabled;
		const scissorTest = renderer.getScissorTest();
		renderer.getViewport( this.viewport );
		renderer.getScissor( this.scissor );
		for ( let i = 0; i < overlays.length; i ++ ) this.visibility[ i ] = overlays[ i ].visible;
		try {

			this.screen.visible = false;
			for ( const object of overlays ) object.visible = false;
			avatar.setFirstPerson( false );
			renderer.xr.enabled = false;
			renderer.setRenderTarget( this.target );
			renderer.setScissorTest( false );
			renderer.render( scene, this.camera );

		} finally {

			avatar.setFirstPerson( true );
			for ( let i = 0; i < overlays.length; i ++ ) overlays[ i ].visible = this.visibility[ i ];
			renderer.setRenderTarget( previousTarget );
			renderer.setViewport( this.viewport );
			renderer.setScissor( this.scissor );
			renderer.setScissorTest( scissorTest );
			renderer.xr.enabled = xrEnabled;
			this.screen.visible = true;

		}

	}

}
