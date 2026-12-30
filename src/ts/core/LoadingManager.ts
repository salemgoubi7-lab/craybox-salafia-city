import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader';
import { SkeletonUtils } from 'three/examples/jsm/utils/SkeletonUtils';
import { LoadingTrackerEntry } from './LoadingTrackerEntry';
import { UIManager } from './UIManager';
import { Scenario } from '../world/Scenario';
import Swal from 'sweetalert2';
import { World } from '../world/World';

// Cache reusable entity GLTF assets (cars, heli, airplane, boxman) so scenario restarts
// never re-download or leak duplicate GPU geometries/textures.
const gltfAssetCache = new Map<string, any>();

function shouldCacheGLTF(path: string): boolean
{
	return !path.toLowerCase().includes('world.glb');
}

function cloneGLTFAsset(gltf: any): any
{
	let hasSkinnedMesh = false;
	gltf.scene.traverse((child: any) => {
		if (child.isSkinnedMesh) hasSkinnedMesh = true;
	});

	const clonedScene = hasSkinnedMesh ? SkeletonUtils.clone(gltf.scene) : gltf.scene.clone(true);
	return {
		...gltf,
		scene: clonedScene,
	};
}

export class LoadingManager
{
	public firstLoad: boolean = true;
	public onFinishedCallback: () => void;
	
	private world: World;
	private gltfLoader: GLTFLoader;
	private loadingTracker: LoadingTrackerEntry[] = [];

	constructor(world: World)
	{
		this.world = world;
		this.gltfLoader = new GLTFLoader();

		this.world.setTimeScale(0);
		UIManager.setUserInterfaceVisible(false);
		UIManager.setLoadingScreenVisible(true);
	}

	public loadGLTF(path: string, onLoadingFinished: (gltf: any) => void): void
	{
		// Resolve against the document base so relative asset paths keep working when
		// the app is served from a sub-path or a preview URL.
		const resolvedPath = new URL(path, document.baseURI).href;
		let trackerEntry = this.addLoadingEntry(path);

		if (shouldCacheGLTF(resolvedPath) && gltfAssetCache.has(resolvedPath))
		{
			const cached = cloneGLTFAsset(gltfAssetCache.get(resolvedPath));
			setTimeout(() => {
				onLoadingFinished(cached);
				this.doneLoading(trackerEntry);
			}, 0);
			return;
		}

		this.gltfLoader.load(resolvedPath,
		(gltf)  =>
		{
			if (shouldCacheGLTF(resolvedPath))
			{
				gltfAssetCache.set(resolvedPath, gltf);
				onLoadingFinished(cloneGLTFAsset(gltf));
			}
			else
			{
				onLoadingFinished(gltf);
			}
			this.doneLoading(trackerEntry);
		},
		(xhr) =>
		{
			if ( xhr.lengthComputable )
			{
				trackerEntry.progress = xhr.loaded / xhr.total;
			}
		},
		(error)  =>
		{
			// Never leave the loading screen stuck at 0% when an asset is missing.
			console.error('Failed to load GLTF asset: ' + resolvedPath, error);
			this.doneLoading(trackerEntry);
		});
	}

	public addLoadingEntry(path: string): LoadingTrackerEntry
	{
		let entry = new LoadingTrackerEntry(path);
		this.loadingTracker.push(entry);

		return entry;
	}

	public doneLoading(trackerEntry: LoadingTrackerEntry): void
	{
		trackerEntry.finished = true;
		trackerEntry.progress = 1;

		if (this.isLoadingDone())
		{
			if (this.onFinishedCallback !== undefined) 
			{
				this.onFinishedCallback();
			}
			else
			{
				UIManager.setUserInterfaceVisible(true);
			}

			UIManager.setLoadingScreenVisible(false);
		}
	}

	public createWelcomeScreenCallback(scenario: Scenario): void
	{
		if (this.onFinishedCallback === undefined)
		{
			this.onFinishedCallback = () =>
			{
				this.world.update(1, 1);
	
				Swal.fire({
					title: scenario.descriptionTitle,
					html: scenario.descriptionContent,
					confirmButtonText: 'Play',
					buttonsStyling: false,
					onClose: () => {
						this.world.setTimeScale(1);
						UIManager.setUserInterfaceVisible(true);
					}
				});
			};
		}
	}

	private getLoadingPercentage(): number
	{
		let done = true;
		let total = 0;
		let finished = 0;

		for (const item of this.loadingTracker)
		{
			total++;
			finished += item.progress;
			if (!item.finished) done = false;
		}

		return (finished / total) * 100;
	}

	private isLoadingDone(): boolean
	{
		for (const entry of this.loadingTracker) {
			if (!entry.finished) return false;
		}
		return true;
	}
}